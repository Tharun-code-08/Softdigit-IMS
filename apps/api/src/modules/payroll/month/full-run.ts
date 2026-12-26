import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type Payslip, type PayrollRun, Prisma, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { loadLawValues } from '../../hr-settings/law-values';
import { payMonth, type PayMonth } from '../month-pay';
import { releasesOf } from '../payslips/release-state';
import type { PayGap } from '../run-staff';
import { addUpHidden, withoutHidden } from '../run-totals';
import { pfAdminCharge } from '../statutory/contributions';
import { money } from '../statutory/pay-view';
import { companyPart, countedWages, statutoryRow } from './company-part';
import { addUp } from './finished';
import { inOrder } from './line-order';
import { calcHash, type LineDetail, type MonthLine, WAGE_METHOD } from './month-lines';
import type { Note } from './month-notes';
import { loadMonth, type LoadedMonth, type LoadedPerson } from './month.loader';
import { personMonth, type ProblemCode } from './person-month';
import type { Statutory } from './statutory';

type Tx = Prisma.TransactionClient;

/** Somebody without a payslip, and where that is put right. */
export type OpenPerson = { employeeId: string; name: string; employeeCode: string; reason: ProblemCode; text: string; link: string };

/** What this person may read of it. */
export type ShownNote = Omit<Note, 'onlyHr' | 'others'>;

/** Who gets a payslip for the month and who does not. Of hidden people only the Owner hears, and only how many there are. */
function staffOf({ rules, people, ...company }: LoadedMonth, month: PayMonth, user: RequestUser) {
  const included: { person: LoadedPerson; lines: MonthLine[]; statutory: Statutory; hash: string | null; notes: ShownNote[] }[] = [];
  const notCalculated: OpenPerson[] = [];
  const payGaps: PayGap[] = [];
  const tellsFacts = isOwnerOrHr(user);
  let hidden = 0;
  for (const person of people) {
    const result = personMonth(person, company, month, tellsFacts);
    if (!result) continue;
    if (person.payHiddenAt) {
      hidden += 1;
      continue;
    }
    const named = { employeeId: person.id, name: person.name, employeeCode: person.employeeCode };
    if ('problem' in result) {
      const { code, text, link } = result.problem;
      notCalculated.push({ ...named, reason: code, text, link });
      continue;
    }
    const { lines, statutory, daysWithoutPay } = result;
    const notes = result.notes.filter(({ onlyHr }) => tellsFacts || !onlyHr).map(({ onlyHr: _onlyHr, others, ...note }) => ({ ...note, ...(!tellsFacts && others) }));
    included.push({ person, lines, statutory, hash: rules && calcHash(rules, lines, statutory), notes });
    if (daysWithoutPay) payGaps.push({ ...named, unpaidDays: daysWithoutPay });
  }
  return { included, notCalculated, payGaps, ownerOnlyCount: user.role === RoleName.OWNER ? hidden : 0 };
}

const monthOf = (run: Pick<PayrollRun, 'periodYear' | 'periodMonth'>) => payMonth(run.periodYear, run.periodMonth);

/**
 * Builds the payslips of a draft of the new payroll from the pay and from what is typed for its month. Every line is written
 * again; a payslip that stays keeps its id. Of the totals only the admin charge is worked out here.
 */
export async function calculateRun(tx: Tx, user: RequestUser, companyId: string, run: PayrollRun) {
  const { id: runId, periodYear: forYear, periodMonth: forMonth } = run;
  const month = monthOf(run);
  const loaded = await loadMonth(tx, companyId, month.start, { runId });
  if (!loaded.rules) {
    throw new ConflictException({ message: 'Nobody has chosen yet where the days of a month come from. Choose it on Pay setup first.', code: 'DAYS_FROM' });
  }
  const { included, ...left } = staffOf(loaded, month, user);

  const existing = await tx.payslip.findMany({ where: { runId }, select: { id: true, employeeId: true, employee: { select: { name: true, employeeCode: true, payHiddenAt: true } } } });
  const payslipIds = new Map(existing.map(({ employeeId, id }) => [employeeId, id]));
  const stays = new Set(included.map(({ person }) => person.id));
  const gone = existing.filter(({ employeeId }) => !stays.has(employeeId));
  // What belongs to a payslip goes with it.
  await tx.payslip.deleteMany({ where: { id: { in: gone.map(({ id }) => id) } } });
  await tx.payslipLine.deleteMany({ where: { payslip: { runId } } });
  await tx.payslipStatutory.deleteMany({ where: { companyId, payslip: { runId } } });

  const added = included.filter(({ person }) => !payslipIds.has(person.id)).map(({ person }) => ({ id: randomUUID(), runId, companyId, employeeId: person.id, forYear, forMonth }));
  for (const { employeeId, id } of added) payslipIds.set(employeeId, id);
  await tx.payslip.createMany({ data: added });
  await tx.payslipLine.createMany({
    data: included.flatMap(({ person, lines }) => lines.map(({ detail, ...line }) => ({ ...line, payslipId: payslipIds.get(person.id)!, isManual: false, detail: detail ?? undefined }))),
  });
  await tx.payslipStatutory.createMany({ data: included.map(({ person, statutory }) => ({ ...statutoryRow(statutory), payslipId: payslipIds.get(person.id)!, month: month.start, companyId })) });
  const [ids, hashes] = [included.map(({ person }) => payslipIds.get(person.id)!), included.map(({ hash }) => hash)];
  await tx.$executeRaw`
    UPDATE payslips p SET calc_hash = v.hash
    FROM unnest(${ids}::uuid[], ${hashes}::text[]) AS v(id, hash)
    WHERE p.id = v.id AND p.run_id = ${runId}::uuid`;
  await tx.payrollRun.update({ where: { id: runId }, data: { rules: loaded.rules, wageMethod: WAGE_METHOD }, select: { id: true } });
  await savePfAdmin(tx, companyId, runId);
  return {
    created: included.length,
    removed: gone.filter(({ employee }) => !isPayHiddenFrom(user, employee)).map(({ employeeId, employee: { name, employeeCode } }) => ({ employeeId, name, employeeCode, manualLines: 0 })),
    ...left,
  };
}

/** The admin charge for PF of a month. A company that is not registered in it pays none. */
const adminChargeFor = (pfSince: Date | null | undefined, pfWages: Parameters<typeof addUp>[0], law: LoadedMonth['law'], { end }: PayMonth) =>
  pfSince && pfSince <= end ? pfAdminCharge(addUp(pfWages), law, end) : new Prisma.Decimal(0);

/** Stores the admin charge of a run, from its stored payslips. */
export async function savePfAdmin(tx: Tx, companyId: string, runId: string): Promise<void> {
  const month = monthOf(await tx.payrollRun.findUniqueOrThrow({ where: { id: runId }, select: { periodYear: true, periodMonth: true } }));
  const payroll = await tx.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true } });
  const { _sum } = await tx.payslipStatutory.aggregate({ where: { companyId, payslip: { runId } }, _sum: { pfWages: true } });
  const pfAdmin = adminChargeFor(payroll?.pfSince, [_sum.pfWages], await loadLawValues(tx), month);
  await tx.payrollRun.update({ where: { id: runId }, data: { pfAdmin }, select: { id: true } });
}

/** Of a run that is past the draft. */
const NO_POINTS = { hasRules: true, notCalculated: [], payGaps: [], ownerOnlyCount: 0, outOfDate: false, notesOf: new Map<string, ShownNote[]>() };

/** A run of the new payroll with its payslips, as this person may see it. `isOn`: the new payroll is switched on. */
export async function fullRun(db: Tx, user: RequestUser, runId: string, isOn: boolean) {
  const { payslips, pfAdmin, ...run } = await db.payrollRun.findUniqueOrThrow({
    where: { id: runId },
    omit: { type: true, ownerOnly: true, rules: true, wageMethod: true, entryNo: true },
    include: {
      payslips: {
        orderBy: { id: 'asc' },
        include: {
          employee: { select: { id: true, name: true, employeeCode: true, payHiddenAt: true } },
          lines: { omit: { payslipId: true, createdAt: true, isManual: true, countsForPt: true, taxable: true }, include: { input: { select: { reason: true, enteredAt: true } } } },
          statutory: { omit: { payslipId: true, companyId: true, month: true }, orderBy: { month: 'asc' } },
        },
      },
    },
  });
  const visible = payslips.filter(({ employee }) => !isPayHiddenFrom(user, employee));
  const isWhole = visible.length === payslips.length;
  const totals = isWhole ? run : withoutHidden(run, addUpHidden(payslips));
  const mayManage = holdsPermission(user.permissions ?? [], 'payroll:manage') && !user.apiKeyId && !user.supportSessionId;
  const mayCalculate = isOn && run.status === 'DRAFT' && mayManage;
  const isApproved = run.status === 'APPROVED' || run.status === 'PAID';
  const mayRelease = isOn && isApproved && mayManage;
  const releases = releasesOf(isApproved ? await db.payslipVersion.findMany({ where: { companyId: run.companyId, runId }, include: { file: { select: { id: true } } } }) : []);
  const releaseOf = ({ employeeId, forYear, forMonth }: Pick<Payslip, 'employeeId' | 'forYear' | 'forMonth'>) => releases({ employeeId, month: payMonth(forYear, forMonth).start });
  const { hasRules, notesOf, ...points } = run.status === 'DRAFT' ? await openPoints(db, user, { ...run, pfAdmin }, payslips) : NO_POINTS;
  const law = await loadLawValues(db);
  const paidOnTop = companyPart(visible.flatMap(({ statutory }) => statutory), visible.flatMap(({ lines }) => lines));
  // For others that of the payslips they see: the charge of all would give the hidden wages away, and none at all that there are some.
  const shownWages = addUp(visible.flatMap(({ statutory }) => statutory.map(({ pfWages }) => pfWages)));
  const charge = isWhole || pfAdmin.isZero() ? pfAdmin : pfAdminCharge(shownWages, law, monthOf(run).end);
  return {
    ...run,
    method: 'FULL' as const,
    grossTotal: money(totals.grossTotal), deductionsTotal: money(totals.deductionsTotal), netTotal: money(totals.netTotal), employeeCount: totals.employeeCount,
    // Without a choice of where the days come from a calculation is always refused.
    actions: [...(mayCalculate && hasRules ? (['generate'] as const) : []), ...(mayRelease && visible.some((payslip) => !releaseOf(payslip).released) ? (['release'] as const) : [])],
    /** Null: calculated by an older server, or not at all. */
    employer: paidOnTop && { ...paidOnTop, pfAdmin: money(charge), total: money(addUp([paidOnTop.total, charge])) },
    payslips: visible.map(({ id, employeeId, employee: { payHiddenAt: _payHiddenAt, ...employee }, gross, deductions, net, lines, statutory, forYear, forMonth }) => ({
      id, employeeId, employee, release: isApproved ? releaseOf({ employeeId, forYear, forMonth }) : undefined, gross: money(gross), deductions: money(deductions), net: money(net),
      employer: companyPart(statutory, lines), wages: countedWages(statutory, lines, law), notes: notesOf.get(employeeId) ?? [],
      lines: lines.sort(inOrder).map(({ amount, detail, input, inputId: _inputId, ...line }) => ({
        ...line, amount: money(amount), isManual: false as const, reason: input?.reason ?? null, detail: detail as LineDetail | null,
      })),
    })),
    ...points,
  };
}

/** What calculating a draft now would leave out, whether it would give other payslips, and what there is to look at on each of them. */
async function openPoints(db: Tx, user: RequestUser, run: Pick<PayrollRun, 'id' | 'companyId' | 'periodYear' | 'periodMonth' | 'pfAdmin'>, payslips: { employeeId: string; calcHash: string | null }[]) {
  const month = monthOf(run);
  const loaded = await loadMonth(db, run.companyId, month.start, { runId: run.id });
  const { included, ...left } = staffOf(loaded, month, user);
  const stored = new Map(payslips.map(({ employeeId, calcHash }) => [employeeId, calcHash]));
  // The charge can change alone, when the first day of the registration is put right.
  const charge = adminChargeFor(loaded.pfSince, included.map(({ statutory }) => statutory.pf?.wages ?? null), loaded.law, month);
  const isSame = stored.size === included.length && charge.equals(run.pfAdmin) && included.every(({ person, hash }) => hash !== null && stored.get(person.id) === hash);
  return { ...left, hasRules: loaded.rules !== null, outOfDate: payslips.length > 0 && !isSame, notesOf: new Map(included.map(({ person, notes }) => [person.id, notes])) };
}

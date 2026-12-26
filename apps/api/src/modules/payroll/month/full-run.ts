import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type Payslip, type PayrollRunStatus, Prisma, RoleName } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { type HrRules, isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { loadLawValues } from '../../hr-settings/law-values';
import { dayBefore, formatDay } from '../pay-lines';
import { payMonth } from '../month-pay';
import { monthInWords } from '../pay-months';
import { releasesOf } from '../payslips/release-state';
import { maySendForReview } from '../run/approval';
import { whyNotApproveNow } from '../run/approval.loader';
import { causesOf, netOf, type SlipLine } from '../run/compare';
import { linesOfMonthBefore, newestHeld } from '../run/held';
import { loadPayDays } from '../run/pay-day.loader';
import type { Printed } from '../run/printed';
import { adminChargeOf } from '../statutory/contributions';
import { money } from '../statutory/pay-view';
import { companyPart, countedWages, statutoryRow } from './company-part';
import { addUp } from './finished';
import { inOrder } from './line-order';
import { type LineDetail, WAGE_METHOD } from './month-lines';
import { calculationOf, isSameAsNow, monthNow, type MonthNow, monthOfRun, openPerson, type RunOf } from './month-now';
import { type ShownNote, shownNotes } from './month-notes';

type Tx = Prisma.TransactionClient;

/**
 * Builds the payslips of a draft of the new payroll from the pay and from what is typed for its month. Every line is written
 * again; a payslip that stays keeps its id. Of the totals only the admin charge is worked out here. `goneHidden`: whose payslip went
 * although their pay is hidden.
 */
export async function calculateRun(tx: Tx, user: RequestUser, run: RunOf) {
  const { id: runId, companyId, periodYear: forYear, periodMonth: forMonth } = run;
  const { month, rules, included, left, payGaps, ownerOnlyCount } = await monthNow(tx, user, run);
  if (!rules) {
    throw new ConflictException({ message: 'Nobody has chosen yet where the days of a month come from. Choose it on Pay setup first.', code: 'DAYS_FROM' });
  }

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
  await tx.payrollRun.update({ where: { id: runId }, data: { rules, wageMethod: WAGE_METHOD }, select: { id: true } });
  await savePfAdmin(tx, run);
  return {
    goneHidden: gone.filter(({ employee }) => employee.payHiddenAt),
    built: {
      created: included.length,
      removed: gone.filter(({ employee }) => !isPayHiddenFrom(user, employee)).map(({ employeeId, employee: { name, employeeCode } }) => ({ employeeId, name, employeeCode, manualLines: 0 })),
      notCalculated: left.map(openPerson), payGaps, ownerOnlyCount,
    },
  };
}

/** The admin charge for PF that a run carries, from its stored payslips and those that are approved for the same month. A company that is not registered in the month pays none. */
export async function savePfAdmin(tx: Tx, { id, companyId, periodYear, periodMonth }: RunOf): Promise<void> {
  const { end } = monthOfRun({ periodYear, periodMonth });
  const payroll = await tx.hrPayroll.findUnique({ where: { companyId }, select: { pfSince: true } });
  let pfAdmin = new Prisma.Decimal(0);
  if (payroll?.pfSince && payroll.pfSince <= end) {
    const wagesOf = async (runId: string) => addUp([(await tx.payslipStatutory.aggregate({ where: { companyId, payslip: { runId } }, _sum: { pfWages: true } }))._sum.pfWages]);
    const others = await tx.payrollRun.findMany({
      where: { companyId, periodYear, periodMonth, id: { not: id }, method: 'FULL', status: { in: ['APPROVED', 'PAID'] }, ownerOnly: false }, select: { id: true, pfAdmin: true },
    });
    const carried = [];
    for (const other of others) carried.push({ pfWages: await wagesOf(other.id), carried: other.pfAdmin });
    pfAdmin = adminChargeOf(await wagesOf(id), carried, await loadLawValues(tx), end);
  }
  await tx.payrollRun.update({ where: { id }, data: { pfAdmin }, select: { id: true } });
}

type Step = 'generate' | 'review' | 'approve' | 'return' | 'release';
/** `isWhole`: the run holds no pay that is hidden from the person. `cannotApprove`: as in whyNotApprove. `isReleased`: every payslip that the person sees was given out. */
type Standing = { status: PayrollRunStatus; isWhole: boolean; hasRules: boolean; isUpToDate: boolean; cannotApprove: string | null; isReleased: boolean };

/** What this person may do with a run now, so that the website offers nothing that would be refused. A run with hidden pay goes on only with the Owner; calculating a draft takes that pay out. */
function stepsOf(user: RequestUser, rules: HrRules, { status, isWhole, hasRules, isUpToDate, cannotApprove, isReleased }: Standing): Step[] {
  if (!holdsPermission(user.permissions ?? [], 'payroll:manage') || user.apiKeyId || user.supportSessionId) return [];
  const release = isReleased ? [] : (['release'] as const);
  switch (status) {
    case 'DRAFT':
      return [...(hasRules ? (['generate'] as const) : []), ...(isWhole && isUpToDate && maySendForReview(user, rules) ? (['review'] as const) : [])];
    case 'REVIEW':
      return isWhole ? [...(cannotApprove === null ? (['approve'] as const) : []), 'return'] : [];
    case 'APPROVED':
      return [...(user.role === RoleName.OWNER ? (['return'] as const) : []), ...release];
    case 'PAID':
      return [...release];
  }
}

/** An approved run is compared with nothing, and nobody is left out of it. */
const pointsOf = (now: MonthNow | null, status: PayrollRunStatus) => ({
  notCalculated: now && status === 'DRAFT' ? now.left.map(openPerson) : [], payGaps: now && status === 'DRAFT' ? now.payGaps : [], ownerOnlyCount: now?.ownerOnlyCount ?? 0,
});

/** A run of the new payroll with its payslips, as this person may see it. `isOn`: the new payroll is switched on. */
export async function fullRun(db: Tx, user: RequestUser, runId: string, { isOn, rules }: { isOn: boolean; rules: HrRules }) {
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
  const { status, companyId } = run;
  const { start } = monthOfRun(run);
  const [law, payDays, held, now, cannotApprove] = await Promise.all([
    loadLawValues(db),
    loadPayDays(db, companyId, start, start),
    newestHeld(db, companyId, start),
    status === 'DRAFT' || status === 'REVIEW' ? monthNow(db, user, run) : null,
    status === 'REVIEW' ? whyNotApproveNow(db, user, companyId, payslips.map(({ employeeId }) => employeeId)) : null,
  ]);
  const before = await linesOfMonthBefore(db, held, start);
  const then = `in ${monthInWords(dayBefore(start))}`;
  const notesOf = new Map<string, ShownNote[]>(now?.included.map(({ person, notes }) => [person.id, shownNotes(notes, isOwnerOrHr(user))]));

  const visible = payslips.filter(({ employee }) => !isPayHiddenFrom(user, employee));
  // A total with hidden pay in it, less the payslips, is that pay.
  const isWhole = visible.length === payslips.length;
  const total = (amount: Prisma.Decimal) => (isWhole ? money(amount) : null);
  const paidOnTop = isWhole ? companyPart(payslips.flatMap(({ statutory }) => statutory), payslips.flatMap(({ lines }) => lines)) : null;
  const isUpToDate = !!now && payslips.length > 0 && isSameAsNow(now, payslips);
  const isApproved = status === 'APPROVED' || status === 'PAID';
  const releases = releasesOf(isApproved ? await db.payslipVersion.findMany({ where: { companyId, runId }, include: { file: { select: { id: true } } } }) : []);
  const releaseOf = ({ employeeId, forYear, forMonth }: Pick<Payslip, 'employeeId' | 'forYear' | 'forMonth'>) => releases({ employeeId, month: payMonth(forYear, forMonth).start });
  return {
    ...run,
    method: 'FULL' as const,
    grossTotal: total(run.grossTotal), deductionsTotal: total(run.deductionsTotal), netTotal: total(run.netTotal), employeeCount: visible.length,
    // Without a choice of where the days come from a calculation is always refused.
    actions: isOn ? stepsOf(user, rules, { status, isWhole, hasRules: !!now?.rules, isUpToDate, cannotApprove, isReleased: visible.every((payslip) => !!releaseOf(payslip).released) }) : [],
    cannotApprove,
    payDue: formatDay(payDays.dueOf(start)),
    calculation: calculationOf(payslips),
    /** Null: calculated by an older server, or not at all, or with hidden pay in it. */
    employer: paidOnTop && { ...paidOnTop, pfAdmin: money(pfAdmin), total: money(addUp([paidOnTop.total, pfAdmin])) },
    payslips: visible.map(({ id, employeeId, employee: { payHiddenAt: _payHiddenAt, ...employee }, gross, deductions, net, lines, statutory, printed, forYear, forMonth }) => {
      const facts = printed as Printed | null;
      const was = before.get(employeeId);
      return {
        id, employeeId, employee: facts ? { ...employee, name: facts.name, employeeCode: facts.employeeCode } : employee,
        release: isApproved ? releaseOf({ employeeId, forYear, forMonth }) : undefined, gross: money(gross), deductions: money(deductions), net: money(net),
        lastMonthNet: was ? money(netOf(was)) : null, causes: was ? causesOf(was, lines as SlipLine[], then) : [],
        facts: facts && { designation: facts.designation, department: facts.department, shop: facts.shop, days: facts.days },
        employer: companyPart(statutory, lines), wages: countedWages(statutory, lines, law), notes: notesOf.get(employeeId) ?? [],
        lines: lines.sort(inOrder).map(({ amount, detail, input, inputId: _inputId, ...line }) => ({
          ...line, amount: money(amount), isManual: false as const, reason: input?.reason ?? null, detail: detail as LineDetail | null,
        })),
      };
    }),
    ...pointsOf(now, status),
    outOfDate: !!now && payslips.length > 0 && !isUpToDate,
  };
}

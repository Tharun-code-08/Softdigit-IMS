import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type HrPayInput, type Payslip, type PayrollRun, PayslipLineKind, type PayslipLineSource, Prisma, RoleName, type SalaryComponentType } from '@prisma/client';
import { isPayHiddenFrom } from '../../../common/auth/hidden-pay';
import { isOwnerOrHr } from '../../../common/auth/hr-office.service';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { payMonth, type PayMonth } from '../month-pay';
import { releasesOf } from '../payslips/release-state';
import type { PayGap } from '../run-staff';
import { addUpHidden, withoutHidden } from '../run-totals';
import { money } from '../statutory/pay-view';
import { calcHash, type LineDetail, type MonthLine } from './month-lines';
import { loadMonth, type LoadedMonth, type LoadedPerson } from './month.loader';
import { personMonth, type ProblemCode } from './person-month';

type Tx = Prisma.TransactionClient;

/** Somebody without a payslip, and where that is put right. */
export type OpenPerson = { employeeId: string; name: string; employeeCode: string; reason: ProblemCode; text: string; link: string };

/** Who gets a payslip for the month and who does not. Of hidden people only the Owner hears, and only how many there are. */
function staffOf({ rules, people, ...company }: LoadedMonth, month: PayMonth, user: RequestUser) {
  const included: { person: LoadedPerson; lines: MonthLine[]; hash: string | null }[] = [];
  const notCalculated: OpenPerson[] = [];
  const payGaps: PayGap[] = [];
  let hidden = 0;
  for (const person of people) {
    const result = personMonth(person, company, month, isOwnerOrHr(user));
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
    included.push({ person, lines, hash: rules && calcHash(rules, lines, statutory) });
    if (daysWithoutPay) payGaps.push({ ...named, unpaidDays: daysWithoutPay });
  }
  return { included, notCalculated, payGaps, ownerOnlyCount: user.role === RoleName.OWNER ? hidden : 0 };
}

const monthOf = (run: Pick<PayrollRun, 'periodYear' | 'periodMonth'>) => payMonth(run.periodYear, run.periodMonth);

/**
 * Builds the payslips of a draft of the new payroll from the pay and from what is typed for its month. Every line is written
 * again; a payslip that stays keeps its id. The totals are not worked out here.
 */
export async function calculateRun(tx: Tx, user: RequestUser, companyId: string, run: PayrollRun) {
  const { id: runId, periodYear: forYear, periodMonth: forMonth } = run;
  const month = monthOf(run);
  const loaded = await loadMonth(tx, companyId, month.start);
  if (!loaded.rules) {
    throw new ConflictException({ message: 'Nobody has chosen yet where the days of a month come from. Choose it on Pay setup first.', code: 'DAYS_FROM' });
  }
  const { included, ...left } = staffOf(loaded, month, user);

  const existing = await tx.payslip.findMany({ where: { runId }, select: { id: true, employeeId: true, employee: { select: { name: true, employeeCode: true, payHiddenAt: true } } } });
  const payslipIds = new Map(existing.map(({ employeeId, id }) => [employeeId, id]));
  const stays = new Set(included.map(({ person }) => person.id));
  const gone = existing.filter(({ employeeId }) => !stays.has(employeeId));
  // The lines go with their payslip.
  await tx.payslip.deleteMany({ where: { id: { in: gone.map(({ id }) => id) } } });
  await tx.payslipLine.deleteMany({ where: { payslip: { runId } } });

  const added = included.filter(({ person }) => !payslipIds.has(person.id)).map(({ person }) => ({ id: randomUUID(), runId, companyId, employeeId: person.id, forYear, forMonth }));
  for (const { employeeId, id } of added) payslipIds.set(employeeId, id);
  await tx.payslip.createMany({ data: added });
  await tx.payslipLine.createMany({
    data: included.flatMap(({ person, lines }) => lines.map(({ detail, ...line }) => ({ ...line, payslipId: payslipIds.get(person.id)!, isManual: false, detail: detail ?? undefined }))),
  });
  const [ids, hashes] = [included.map(({ person }) => payslipIds.get(person.id)!), included.map(({ hash }) => hash)];
  await tx.$executeRaw`
    UPDATE payslips p SET calc_hash = v.hash
    FROM unnest(${ids}::uuid[], ${hashes}::text[]) AS v(id, hash)
    WHERE p.id = v.id AND p.run_id = ${runId}::uuid`;
  await tx.payrollRun.update({ where: { id: runId }, data: { rules: loaded.rules }, select: { id: true } });
  return {
    created: included.length,
    removed: gone.filter(({ employee }) => !isPayHiddenFrom(user, employee)).map(({ employeeId, employee: { name, employeeCode } }) => ({ employeeId, name, employeeCode, manualLines: 0 })),
    ...left,
  };
}

type StoredLine = { id: string; componentId: string | null; amount: Prisma.Decimal; detail: Prisma.JsonValue; name: string; type: SalaryComponentType; kind: PayslipLineKind | null; source: PayslipLineSource | null; input: Pick<HrPayInput, 'reason' | 'enteredAt'> | null };

const KINDS = Object.values(PayslipLineKind);
/** The pay, what a rule adds to it, and what was typed. */
const SOURCES: PayslipLineSource[] = ['PAY', 'RULE', 'INPUT'];
/** Two lines of one part, such as one per month and one per hour, by what they come from. Never by the id alone: each calculation makes new ones. */
function inPart(a: StoredLine, b: StoredLine): number {
  const placeOf = ({ componentId, detail }: StoredLine) => {
    const from = detail as LineDetail | null;
    return [componentId ?? '', from?.of ?? '', from && 'amounts' in from ? from.amounts[0].from : ''];
  };
  const [first, second] = [placeOf(a), placeOf(b)];
  const at = first.findIndex((place, i) => place !== second[i]);
  if (at >= 0) return first[at] < second[at] ? -1 : 1;
  return a.amount.comparedTo(b.amount) || (a.id < b.id ? -1 : 1);
}
/** Earnings before deductions, in each the pay by kind and name, and typed lines as they were typed. */
function inOrder(a: StoredLine, b: StoredLine): number {
  const placeOf = ({ type, source, input, kind }: StoredLine) => [Number(type === 'DEDUCTION'), SOURCES.indexOf(source!), input?.enteredAt.getTime() ?? 0, KINDS.indexOf(kind!)];
  const [first, second] = [placeOf(a), placeOf(b)];
  const at = first.findIndex((place, i) => place !== second[i]);
  if (at >= 0) return first[at] - second[at];
  return a.name.localeCompare(b.name) || inPart(a, b);
}

/** A run of the new payroll with its payslips, as this person may see it. `isOn`: the new payroll is switched on. */
export async function fullRun(db: Tx, user: RequestUser, runId: string, isOn: boolean) {
  const { payslips, ...run } = await db.payrollRun.findUniqueOrThrow({
    where: { id: runId },
    omit: { type: true, ownerOnly: true, rules: true, wageMethod: true, pfAdmin: true, entryNo: true },
    include: {
      payslips: {
        orderBy: { id: 'asc' },
        include: {
          employee: { select: { id: true, name: true, employeeCode: true, payHiddenAt: true } },
          lines: { omit: { payslipId: true, createdAt: true, isManual: true, wageGroup: true, owedId: true }, include: { input: { select: { reason: true, enteredAt: true } } } },
        },
      },
    },
  });
  const visible = payslips.filter(({ employee }) => !isPayHiddenFrom(user, employee));
  const totals = visible.length === payslips.length ? run : withoutHidden(run, addUpHidden(payslips));
  const mayManage = holdsPermission(user.permissions ?? [], 'payroll:manage') && !user.apiKeyId && !user.supportSessionId;
  const mayCalculate = isOn && run.status === 'DRAFT' && mayManage;
  const isApproved = run.status === 'APPROVED' || run.status === 'PAID';
  const mayRelease = isOn && isApproved && mayManage;
  const releases = releasesOf(isApproved ? await db.payslipVersion.findMany({ where: { companyId: run.companyId, runId }, include: { file: { select: { id: true } } } }) : []);
  const releaseOf = ({ employeeId, forYear, forMonth }: Pick<Payslip, 'employeeId' | 'forYear' | 'forMonth'>) => releases({ employeeId, month: payMonth(forYear, forMonth).start });
  const { hasRules, ...points } = run.status === 'DRAFT' ? await openPoints(db, user, run, payslips) : { hasRules: true, notCalculated: [], payGaps: [], ownerOnlyCount: 0, outOfDate: false };
  return {
    ...run,
    method: 'FULL' as const,
    grossTotal: money(totals.grossTotal), deductionsTotal: money(totals.deductionsTotal), netTotal: money(totals.netTotal), employeeCount: totals.employeeCount,
    // Without a choice of where the days come from a calculation is always refused.
    actions: [...(mayCalculate && hasRules ? (['generate'] as const) : []), ...(mayRelease && visible.some((payslip) => !releaseOf(payslip).released) ? (['release'] as const) : [])],
    payslips: visible.map(({ id, employeeId, employee: { payHiddenAt: _payHiddenAt, ...employee }, gross, deductions, net, lines, forYear, forMonth }) => ({
      id, employeeId, employee, release: isApproved ? releaseOf({ employeeId, forYear, forMonth }) : undefined, gross: money(gross), deductions: money(deductions), net: money(net),
      lines: lines.sort(inOrder).map(({ amount, detail, input, inputId: _inputId, ...line }) => ({
        ...line, amount: money(amount), isManual: false as const, reason: input?.reason ?? null, detail: detail as LineDetail | null,
      })),
    })),
    ...points,
  };
}

/** What calculating a draft now would leave out, and whether it would give other payslips. */
async function openPoints(db: Tx, user: RequestUser, run: Pick<PayrollRun, 'companyId' | 'periodYear' | 'periodMonth'>, payslips: { employeeId: string; calcHash: string | null }[]) {
  const month = monthOf(run);
  const loaded = await loadMonth(db, run.companyId, month.start);
  const { included, ...left } = staffOf(loaded, month, user);
  const stored = new Map(payslips.map(({ employeeId, calcHash }) => [employeeId, calcHash]));
  const isSame = stored.size === included.length && included.every(({ person, hash }) => hash !== null && stored.get(person.id) === hash);
  return { ...left, hasRules: loaded.rules !== null, outOfDate: payslips.length > 0 && !isSame };
}

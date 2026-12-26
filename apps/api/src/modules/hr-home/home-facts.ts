import type { HrPaymentState, PayrollRunStatus, PayrollRunType, Prisma } from '@prisma/client';
import { indianMobile } from '../../common/auth/staff-login';
import { addDays } from '../attendance/person-days';
import { hasLeft } from '../employees/leaving';
import type { HrChange } from '../employees/hr-history';
import { workingPeriod, type Employment } from '../hr-setup/roster-day';
import { byName, type Named } from '../hr-setup-list/setup-facts';
import { formatDay } from '../payroll/pay-lines';
import { isLate, isMade } from '../payroll/payments/payment-lines';

/** What Home works out from what the other parts gave it. No database here. */

/** "The last 30 days" and "within 30 days", both with today. */
export const SOON = 30;
/** A block names this many people and says how many there are. */
export const LONGEST = 20;

export type NameList = { count: number; people: Named[] };
export const listOf = (people: readonly Named[]): NameList => ({ count: people.length, people: people.slice(0, LONGEST).map(({ id, name }) => ({ id, name })) });

export const soonAfter = (today: Date) => addDays(today, SOON);

export const worksOn = <P extends Employment>(people: readonly P[], today: Date): P[] => people.filter((person) => workingPeriod(person, today, today) !== null);

/** `working`: the people who work here today. */
export function peopleCounts(working: readonly Employment[], today: Date): { working: number; onNotice: number; joined: number; leaving: number } {
  const count = (fits: (person: Employment) => boolean) => working.filter(fits).length;
  return {
    working: working.length,
    onNotice: count(({ status }) => status === 'ON_NOTICE'),
    joined: count(({ joiningDate }) => joiningDate !== null && joiningDate > addDays(today, -SOON)),
    leaving: count(({ exitDate }) => exitDate !== null && exitDate <= soonAfter(today)),
  };
}

type Run = {
  periodYear: number; periodMonth: number; status: PayrollRunStatus; netTotal: Prisma.Decimal; employeeCount: number;
  reviewedAt: Date | null; approvedAt: Date | null;
};
const monthOf = ({ periodYear, periodMonth }: Run) => `${periodYear}-${String(periodMonth).padStart(2, '0')}`;

/** The runs in this state, newest first, with the moment since when they are. A month can have two: one of the Owner's own opens by its id. */
export const runsIn = (runs: readonly (Run & { id: string; ownerOnly?: boolean })[], status: 'REVIEW' | 'APPROVED') =>
  runs.filter((run) => run.status === status).map((run) => ({ id: run.id, ownerOnly: run.ownerOnly ?? false, month: monthOf(run), since: (status === 'REVIEW' ? run.reviewedAt : run.approvedAt)?.toISOString() ?? null }));

type PaidRun = Run & { id: string; ownerOnly?: boolean; type?: PayrollRunType };
/** What was said of the payments of a run: in which state how many are, when they were due, and on which day it was approved. */
type Payments = { states: readonly { state: HrPaymentState; count: number }[]; due: Date | null; approvedOn: Date };

/**
 * An approved run of the new payroll that waits for a payment longer than it should; null: it does not. One that was approved before
 * there were payments has nobody who is open or held, and nobody can be paid by it.
 */
export function lateRun(run: PaidRun, { states, due, approvedOn }: Payments, today: Date) {
  const waits = isMade(run, states) ? states : [{ state: 'OPEN' } as const];
  if (!isLate(waits, due, approvedOn, today)) return null;
  const count = (state: HrPaymentState) => states.find((one) => one.state === state)?.count ?? 0;
  const [row] = runsIn([run], 'APPROVED');
  return { ...row, due: due && formatDay(due), open: count('OPEN'), held: count('HELD') };
}

export type RunNow = {
  month: string; status: PayrollRunStatus;
  /** Null while the payslips are not made: nobody knows yet. */
  people: number | null; net: string | null;
  /** More (or less, below zero) than in the newest run before it that has payslips. */
  before: { month: string; people: number; net: string } | null;
};
/** `runs`: newest month first. */
export function newestRun(runs: readonly Run[]): RunNow | null {
  const [run, ...older] = runs;
  if (!run) return null;
  const shown = { month: monthOf(run), status: run.status };
  if (!run.employeeCount) return { ...shown, people: null, net: null, before: null };
  const before = older.find(({ employeeCount }) => employeeCount > 0);
  return {
    ...shown, people: run.employeeCount, net: run.netTotal.toFixed(2),
    before: before ? { month: monthOf(before), people: run.employeeCount - before.employeeCount, net: run.netTotal.minus(before.netTotal).toFixed(2) } : null,
  };
}

/** The approval of the newest run that has one. Without any: the last 30 days. */
export function lastApproval(runs: readonly Run[], now: Date): { at: Date; month: string | null } {
  const run = runs.find(({ approvedAt }) => approvedAt !== null);
  return run ? { at: run.approvedAt!, month: monthOf(run) } : { at: addDays(now, -SOON), month: null };
}

export type LeftLine = { employeeId: string | null; changes: unknown };
type Leaver = Named & Pick<Employment, 'status' | 'isActive'>;
const says = ({ changes }: LeftLine, field: string, value: string) => (changes as HrChange[]).some((change) => change.field === field && change.to === value);
/**
 * Who left by one of these lines, newest first, and has not come back. Somebody who had left before is no new leaver: not when
 * their record was only archived since, and not when it was archived before and only their last day was set right since.
 */
export function leftBy(lines: readonly LeftLine[], people: ReadonlyMap<string, Leaver>): Named[] {
  const archived = new Set(lines.filter((line) => says(line, 'isActive', 'false')).map(({ employeeId }) => employeeId));
  const left = lines.flatMap((line) => {
    const person = line.employeeId ? people.get(line.employeeId) : undefined;
    if (!person || !hasLeft(person)) return [];
    const isExit = says(line, 'status', 'EXITED') && (person.isActive || archived.has(person.id));
    return isExit || person.status !== 'EXITED' ? [person] : [];
  });
  return [...new Set(left)];
}

/** The people behind each mobile number that more than one of them has. The number itself is not told. */
export function sameNumbers(people: readonly (Named & Pick<Employment, 'status' | 'isActive'> & { phone: string | null })[]): Named[][] {
  const having = new Map<string, Named[]>();
  for (const person of people) {
    const number = hasLeft(person) ? null : indianMobile(person.phone);
    if (number) having.set(number, [...(having.get(number) ?? []), { id: person.id, name: person.name }]);
  }
  return [...having.values()].filter((same) => same.length > 1).map((same) => same.sort(byName)).sort(([a], [b]) => byName(a, b));
}

import type { HrPayInput, HrPayment, HrPaymentState, PayrollRun, PayrollRunType } from '@prisma/client';
import { Prisma } from '@prisma/client';
import { dayAfter } from '../pay-lines';

/**
 * Who is still to be paid from a run of the new payroll. A line is what one person gets from one run. It leaves a bank file only when
 * somebody says that the bank did not pay it from there, and will not. No database here.
 */
export type PayLine = Pick<HrPayment, 'id' | 'employeeId' | 'amount' | 'state' | 'fileId' | 'bankAccountId'>;
type Stated = Pick<PayLine, 'state'>;
type PaidRun = Pick<PayrollRun, 'status' | 'netTotal'>;

/** Money went out or may be going out, also when it came back. A run with one of these never goes back to draft. */
export const MOVED: readonly HrPaymentState[] = ['PAID', 'CAME_BACK', 'SENT'];
/** A run and a person have at most one of these. The index hr_payments_one_live_key has the same list. */
export const LIVE: readonly HrPaymentState[] = ['OPEN', 'HELD', 'PAID', 'SENT'];
const isUnpaid = ({ state }: Stated) => state === 'OPEN' || state === 'HELD' || state === 'SENT';

/** False: the run was approved before there were payments, so nobody can be recorded as paid. */
export const isMade = ({ status, netTotal }: PaidRun, all: readonly Stated[]): boolean =>
  (status !== 'APPROVED' && status !== 'PAID') || netTotal.lte(0) || all.some(({ state }) => LIVE.includes(state));

export type PaidState = 'NONE' | 'PART' | 'ALL';
/** `shown`: the lines that the reader sees. What came back or was a mistake says nothing. */
export function paidState(run: PaidRun, all: readonly Stated[], shown: readonly Stated[]): PaidState {
  if ((run.status !== 'APPROVED' && run.status !== 'PAID') || !isMade(run, all)) return 'NONE';
  if (!shown.some(isUnpaid)) return 'ALL';
  return shown.some(({ state }) => state === 'PAID') ? 'PART' : 'NONE';
}

export const sumOf = (lines: readonly Pick<PayLine, 'amount'>[]): Prisma.Decimal => lines.reduce((sum, { amount }) => sum.plus(amount), new Prisma.Decimal(0));

/** 17 letters and digits, which every bank takes: SAL, the month of the salary and the first ten signs of the id. A line keeps its own for ever. */
export const referenceOf = (paymentId: string, month: Date): string => `SAL${month.toISOString().slice(2, 7).replace('-', '')}${paymentId.replaceAll('-', '').slice(0, 10).toUpperCase()}`;

/** The files that these lines stand in but for the one they were paid by, each once. */
export const filesOf = (lines: readonly Pick<PayLine, 'fileId'>[], paidBy: string | null): string[] =>
  [...new Set(lines.flatMap(({ fileId }) => (fileId && fileId !== paidBy ? [fileId] : [])))].sort();

/** Whether somebody has said of exactly these files that the bank did not pay from them. One too many was not about these lines. */
export const areNamed = (files: readonly string[], notPaidBy: readonly string[]): boolean =>
  new Set(notPaidBy).size === notPaidBy.length && files.length === notPaidBy.length && files.every((file) => notPaidBy.includes(file));

/** What stands on a run that is paid: the newest day, and the reference when all have the same. */
export function lastPayment(paid: readonly Pick<HrPayment, 'paidOn' | 'reference'>[]): { paymentDate: Date; paymentReference: string | null } {
  const [first] = paid;
  return {
    paymentDate: new Date(Math.max(...paid.map(({ paidOn }) => paidOn!.getTime()))),
    paymentReference: paid.every(({ reference }) => reference === first.reference) ? first.reference : null,
  };
}

/** The run that is paid. `month`: its first day. */
export type RunOfPayments = { id: string; type: PayrollRunType; month: Date };
/** An input of the kind HOLD that was not taken out. `runId`: null for one that holds a month. */
export type Hold = Pick<HrPayInput, 'id' | 'month' | 'reason'> & { runId: string | null };
type HeldBy = Pick<Hold, 'id' | 'month' | 'runId'>;
/**
 * What holds the salary of a person in a run: a hold of this very run, or one of a month whose normal pay is in it. In a monthly run also
 * one of its own month. `heldMonths`: the months that payslips of the person in this run hold.
 */
export function holdOf<H extends HeldBy>(holds: readonly H[], run: RunOfPayments, heldMonths: readonly Date[]): H | null {
  const months = new Set([...heldMonths, ...(run.type === 'MONTHLY' ? [run.month] : [])].map((month) => month.getTime()));
  return holds.find(({ runId }) => runId === run.id) ?? holds.find(({ runId, month }) => runId === null && months.has(month.getTime())) ?? null;
}

/**
 * Where a hold belongs that somebody has entered at the payment, once the run goes back to draft. Like one that is typed it holds the newest month whose
 * normal pay is in the run. Without such a month, and beside the monthly runs, it holds this run alone: the month can be paid by
 * another run, of which the same people need not know.
 */
export function holdFor(run: RunOfPayments, heldMonths: readonly Date[]): Pick<Hold, 'month' | 'runId'> {
  if (run.type !== 'MONTHLY' || !heldMonths.length) return { month: run.month, runId: run.id };
  return { month: new Date(Math.max(...heldMonths.map((day) => day.getTime()))), runId: null };
}

/** One payslip of a run. `holdsMonth`: the month whose normal pay it has, if any. */
export type PaidSlip = { employeeId: string; net: Prisma.Decimal; holdsMonth: Date | null };
export type NewLine = { employeeId: string; amount: Prisma.Decimal; hold: Hold | null };
/**
 * One line for each person who gets something, over all payslips of the person: the pay with arrears, less what is overpaid and advances.
 * Nobody is paid 0 or less. Null when the payslips do not add up to the total that was approved.
 */
export function newLines(slips: readonly PaidSlip[], netTotal: Prisma.Decimal, run: RunOfPayments, holdsOf: ReadonlyMap<string, readonly Hold[]>): NewLine[] | null {
  const people = new Map<string, PaidSlip[]>();
  for (const slip of slips) people.set(slip.employeeId, [...(people.get(slip.employeeId) ?? []), slip]);
  const lines = [...people].map(([employeeId, own]): NewLine => ({
    employeeId, amount: sumOf(own.map(({ net }) => ({ amount: net }))), hold: holdOf(holdsOf.get(employeeId) ?? [], run, own.flatMap(({ holdsMonth }) => holdsMonth ?? [])),
  }));
  return sumOf(lines).eq(netTotal) ? lines.filter(({ amount }) => amount.gt(0)) : null;
}

/**
 * Whether an approved run waits for a payment longer than it should: from the day after its pay was due, or, for a run without such a
 * day, from the day after its approval. A salary that is held stays named on every day, so that nobody forgets it.
 */
export function isLate(shown: readonly Stated[], dueOn: Date | null, approvedOn: Date, today: Date): boolean {
  if (shown.some(({ state }) => state === 'HELD')) return true;
  return shown.some(({ state }) => state === 'OPEN' || state === 'SENT') && today >= dayAfter(dueOn ?? approvedOn);
}

/** Each run and file has a name of its own, because people upload them from a folder with many. `own`: with people whose pay is hidden. */
export function fileNameOf({ id, type, month }: RunOfPayments, { no, own, format }: { no: number; own: boolean; format: string }, employeeCode: string | null): string {
  const kind = { MONTHLY: '', LEAVER: `-leaver-${(employeeCode ?? '').replace(/[^A-Za-z0-9]/g, '-')}-${id.slice(0, 4)}`, EXTRA: `-extra-${id.slice(0, 4)}` }[type];
  return `salaries-${month.toISOString().slice(0, 7)}${kind}${own ? '-own' : ''}-file-${no}.${format}`;
}

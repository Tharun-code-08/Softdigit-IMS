import { randomUUID } from 'node:crypto';
import { ConflictException } from '@nestjs/common';
import { type HrPaymentState, type PayrollRun, type Prisma, RoleName } from '@prisma/client';
import { lockPeople } from '../../../common/auth/staff-phones';
import type { RequestUser } from '../../../common/types/request-user';
import { type HrChange, type PaymentAction, recordHrChange, recordHrChanges } from '../../employees/hr-history';
import { monthOfRun } from '../month/month-now';
import { monthText } from '../pay-months';
import { groupBy } from '../run-staff';
import { money } from '../statutory/pay-view';
import { areNamed, filesOf, type Hold, holdFor, holdOf, MOVED, newLines, type PaidSlip, type PaidState, paidState, type RunOfPayments } from './payment-lines';
import { inAFile, paymentsChanged, paymentsStarted, withTheBank } from './refusals';

type Tx = Prisma.TransactionClient;
const UNPAID = ['OPEN', 'HELD'] satisfies HrPaymentState[];

export const WITH_PERSON = {
  employee: { select: { id: true, name: true, employeeCode: true, userId: true, payHiddenAt: true, staffLogin: { select: { userId: true } } } },
  file: { select: { id: true, no: true, ownerOnly: true } },
} satisfies Prisma.HrPaymentInclude;
export type NamedLine = Prisma.HrPaymentGetPayload<{ include: typeof WITH_PERSON }>;

export const runOfPayments = (run: PayrollRun): RunOfPayments => ({ id: run.id, type: run.type, month: monthOfRun(run).start });

/** Whether money went out by this run, also when it came back. */
export const hasMoneyMoved = async (db: Pick<Tx, 'hrPayment'>, runId: string): Promise<boolean> =>
  (await db.hrPayment.findFirst({ where: { runId, state: { in: [...MOVED] } }, select: { id: true } })) !== null;
export async function assertNobodyPaid(tx: Tx, runId: string): Promise<void> {
  if (!(await hasMoneyMoved(tx, runId))) return;
  throw (await tx.hrPayment.findFirst({ where: { runId, state: 'SENT' }, select: { id: true } })) ? withTheBank() : paymentsStarted();
}

/** How many payments of each run stand in which state. `ofHidden`: also those of people whose pay is hidden. */
export async function statesOf(db: Pick<Tx, 'hrPayment'>, runIds: string[], ofHidden: boolean): Promise<Map<string, { state: HrPaymentState; count: number }[]>> {
  if (!runIds.length) return new Map();
  const rows = await db.hrPayment.groupBy({ by: ['runId', 'state'], where: { runId: { in: runIds }, ...(ofHidden ? {} : { employee: { payHiddenAt: null } }) }, _count: { _all: true } });
  return new Map([...groupBy(rows, ({ runId }) => runId)].map(([runId, ofRun]) => [runId, ofRun.map(({ state, _count }) => ({ state, count: _count._all }))]));
}

/** Whether the people whom this reader sees are paid, for each of these runs, in as many queries for many of them as for one. */
export async function paidOfRuns(db: Pick<Tx, 'hrPayment'>, user: Pick<RequestUser, 'role'>, runs: readonly Pick<PayrollRun, 'id' | 'status' | 'netTotal'>[]): Promise<(runId: string) => PaidState> {
  const done = runs.filter(({ status }) => status === 'APPROVED' || status === 'PAID').map(({ id }) => id);
  const all = await statesOf(db, done, true);
  const shown = user.role === RoleName.OWNER ? all : await statesOf(db, done, false);
  const paid = new Map(runs.map((run) => [run.id, paidState(run, all.get(run.id) ?? [], shown.get(run.id) ?? [])]));
  return (runId) => paid.get(runId)!;
}

/** The payslips of a run that is past the draft, each with the month that it holds. Somebody can have several. */
const slipsOf = (tx: Tx, runId: string): Promise<PaidSlip[]> => tx.payslip.findMany({ where: { runId }, orderBy: { id: 'asc' }, select: { employeeId: true, net: true, holdsMonth: true } });

/** What still holds the salary of these people, by their id, that of the oldest month first. */
export async function loadHolds(tx: Tx, companyId: string, employeeIds: string[]): Promise<Map<string, Hold[]>> {
  const rows = await tx.hrPayInput.findMany({
    where: { companyId, employeeId: { in: employeeIds }, kind: 'HOLD', takenOutAt: null }, orderBy: [{ month: 'asc' }, { id: 'asc' }], select: { id: true, employeeId: true, month: true, reason: true, runId: true },
  });
  return new Map([...groupBy(rows, ({ employeeId }) => employeeId)].map(([id, holds]) => [id, holds.map(({ month, reason, runId, id: holdId }) => ({ id: holdId, month, reason, runId }))]));
}

type AboutPerson = { employeeId: string; isHidden: boolean; changes: HrChange[] };
/** A line for each person. One about somebody whose pay is hidden is for the Owner alone, also after it is shown again. */
export async function tellOfPayments(tx: Tx, user: RequestUser, run: Pick<PayrollRun, 'id' | 'ownerOnly'>, action: PaymentAction, people: readonly AboutPerson[], reason?: string): Promise<void> {
  for (const ownerOnly of [false, true]) {
    const theirs = people.filter(({ isHidden }) => (run.ownerOnly || isHidden) === ownerOnly);
    if (theirs.length) await recordHrChanges(tx, user, { action, reason, runId: run.id, ownerOnly, people: theirs.map(({ employeeId, changes }) => ({ employeeId, changes })) });
  }
}

/** Whether the log of the company may say that something was done about the payments of these people: not of a run of the Owner's, nor of hidden pay alone. */
export const isTold = (run: Pick<PayrollRun, 'ownerOnly'>, lines: readonly { employee: { payHiddenAt: Date | null } }[]) => !run.ownerOnly && !lines.every(({ employee }) => employee.payHiddenAt !== null);

/** For the history: the numbers of these files. Those of the Owner's own have a field that nobody else is shown. */
export function fileChanges(field: 'file' | 'notPaidBy', files: readonly { no: number; ownerOnly: boolean }[]): HrChange[] {
  const numbers = (own: boolean) => files.filter(({ ownerOnly }) => ownerOnly === own).map(({ no }) => no).sort((a, b) => a - b).join(', ');
  return [{ field, to: numbers(false) }, { field: `${field}Own`, to: numbers(true) }].filter(({ to }) => to);
}

/**
 * Nobody leaves a bank file before somebody has said of exactly these files that the bank did not pay from them, and will not. `paidBy`:
 * the file that has just paid them. Answers the files that they leave.
 */
export function assertNotInFile(lines: readonly NamedLine[], paidBy: string | null, notPaidBy: readonly string[]): NonNullable<NamedLine['file']>[] {
  const ids = filesOf(lines, paidBy);
  const files = new Map(lines.flatMap(({ file }) => (file && ids.includes(file.id) ? [[file.id, file] as const] : [])));
  if (areNamed(ids, notPaidBy.map((id) => id.toLowerCase()))) return [...files.values()];
  // Of a file was said that nobody here stands in: the page was another one.
  if (!ids.length) throw paymentsChanged();
  throw inAFile(lines.filter(({ fileId }) => fileId && files.has(fileId)).map(({ employee }) => employee), [...files.values()]);
}

/**
 * Once a run of the new payroll is approved: one payment for each person who gets something, held where somebody has held the salary. In
 * the transaction of the approval, after the lock of the run.
 */
export async function makePayments(tx: Tx, user: RequestUser, run: PayrollRun): Promise<void> {
  const { id: runId, companyId } = run;
  // A server from before there were payments leaves them when it sends a run back.
  await tx.hrPayment.deleteMany({ where: { runId, state: { in: UNPAID } } });
  const slips = await slipsOf(tx, runId);
  const lines = newLines(slips, run.netTotal, runOfPayments(run), await loadHolds(tx, companyId, slips.map(({ employeeId }) => employeeId)));
  if (!lines) {
    throw new ConflictException({ message: 'The payslips no longer add up to the total of this run. Send it back to draft and calculate it again.', code: 'RUN_TOTAL_CHANGED' });
  }
  const now = new Date();
  await tx.hrPayment.createMany({
    data: lines.map(({ employeeId, amount, hold }) => ({ companyId, runId, employeeId, amount, state: hold ? 'HELD' : 'OPEN', reason: hold?.reason, changedById: user.id, changedAt: now, createdAt: now })),
  });
  const held = lines.flatMap(({ hold, ...line }) => (hold ? [{ ...line, reason: hold.reason }] : []));
  if (!held.length) return;
  const hidden = await tx.employee.findMany({ where: { companyId, id: { in: held.map(({ employeeId }) => employeeId) }, payHiddenAt: { not: null } }, select: { id: true } });
  // Whoever approves may not be the Owner, who then hears of each salary that is held only by this.
  for (const { employeeId, amount, reason } of held) {
    await tellOfPayments(tx, user, run, 'PAYMENT_HELD', [{ employeeId, isHidden: hidden.some(({ id }) => id === employeeId), changes: [{ field: 'amount', to: money(amount) }] }], reason);
  }
}

/**
 * Before an approved run goes back to draft, after the lock of the run and while its payslips still say which months they hold: its
 * payments go, unless money has moved. What was held stays held for the next approval, and what was released stays released, for this very run
 * and for the months that these payslips hold: a hold of any other month belongs to the run that has it. Answers what the history says of the files that people have left.
 */
export async function dropPayments(tx: Tx, user: RequestUser, run: PayrollRun, notPaidBy: readonly string[]): Promise<HrChange[]> {
  const { id: runId, companyId } = run;
  await assertNobodyPaid(tx, runId);
  const lines = await tx.hrPayment.findMany({ where: { runId, state: { in: UNPAID } }, include: WITH_PERSON, orderBy: { id: 'asc' } });
  const left = assertNotInFile(lines, null, notPaidBy);

  const [paid, slips, holds] = [runOfPayments(run), groupBy(await slipsOf(tx, runId), ({ employeeId }) => employeeId), await loadHolds(tx, companyId, lines.map(({ employeeId }) => employeeId))];
  const monthsOf = (employeeId: string) => (slips.get(employeeId) ?? []).flatMap(({ holdsMonth }) => holdsMonth ?? []);
  const holdsOf = ({ employeeId }: NamedLine) => (holds.get(employeeId) ?? []).filter((hold) => holdOf([hold], paid, monthsOf(employeeId)));
  const isHere = ({ employeeId }: NamedLine, month: Date) => monthsOf(employeeId).some((one) => one.getTime() === month.getTime());
  const toHold = lines.filter((line) => line.state === 'HELD' && !holdsOf(line).length);
  const released = lines.filter(({ state }) => state === 'OPEN').flatMap((line) => holdsOf(line).filter((hold) => hold.runId !== null || isHere(line, hold.month)).map((hold) => ({ line, hold })));
  await lockPeople(tx, companyId, [...toHold, ...released.map(({ line }) => line)].map(({ employeeId }) => employeeId));

  const now = new Date();
  const isOwners = ({ employee }: NamedLine) => run.ownerOnly || employee.payHiddenAt !== null;
  const about = (line: NamedLine, forRun: string | null) => (forRun ? { runId: forRun, ownerOnly: isOwners(line) } : { ownerOnly: isOwners(line) });
  const changes = (month: Date, side: 'from' | 'to'): HrChange[] => [{ field: 'month', [side]: monthText(month) }, { field: 'hold', [side]: 'yes' }];
  for (const line of toHold) {
    const { employeeId, reason, changedById } = line;
    const { month, runId: onlyRun } = holdFor(paid, monthsOf(employeeId));
    await tx.hrPayInput.create({ data: { companyId, employeeId, month, runId: onlyRun, kind: 'HOLD', reason: reason!, key: randomUUID(), enteredById: changedById, enteredAt: now } });
    await recordHrChange(tx, user, { action: 'PAY_INPUT_ADDED', employeeId, reason: reason!, ...about(line, onlyRun), changes: changes(month, 'to') });
  }
  await tx.hrPayInput.updateMany({ where: { id: { in: released.map(({ hold }) => hold.id) } }, data: { takenOutById: user.id, takenOutAt: now } });
  for (const { line, hold } of released) {
    await recordHrChange(tx, user, { action: 'PAY_INPUT_TAKEN_OUT', employeeId: line.employeeId, ...about(line, hold.runId), changes: changes(hold.month, 'from') });
  }
  await tx.hrPayment.deleteMany({ where: { runId, state: { in: UNPAID } } });
  return fileChanges('notPaidBy', left);
}

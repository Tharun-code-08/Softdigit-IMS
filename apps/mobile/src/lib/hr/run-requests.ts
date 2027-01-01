import { describeError, refusalDetails } from '@/lib/errors';
import { MONTH } from '@/lib/hr/address';
import { paise, sentAmount, wrongAmount } from '@/lib/hr/amounts';
import type { HrRequest } from '@/lib/hr/answer-request';
import { formatMonth } from '@/lib/hr/dates';
import type { PartType, RunStatus } from '@/lib/hr/pay-types';
import { isOtherRun, rupees, type RunType } from '@/lib/hr/payroll-format';
import { mayBeSaved, saveEnd } from '@/lib/hr/save-problem';
import type { NotCalculated, PayrollRun, RunCheck } from '@/lib/hr/run-types';

/**
 * The steps of a payroll run as they are sent, and what a refusal of one says. What goes with a step is what the person was shown, and
 * the server refuses when that is another thing by now. The website's hooks/use-payroll, PayRunDialog and
 * ReturnRunDialog. Those about the payments of a run stand in payment-requests.
 */

const codeOf = (error: unknown) => describeError(error).code;

/** The server works out the whole run anew for a step of it. */
const STEP_MS = 120_000;
const step = (runId: string, name: string, body: object): HrRequest => ({ path: `/payroll/runs/${encodeURIComponent(runId)}/${name}`, body, isOne: true, timeoutMs: STEP_MS });

/** `named`: exactly the people who were shown as not calculated. */
export const reviewOldRequest = (runId: string, named: readonly Pick<NotCalculated, 'employeeId'>[]) => step(runId, 'review', { confirmedEmployeeIds: named.map(({ employeeId }) => employeeId) });
/** `check`: whose points were ticked, each of them, with the payslips that they are about. */
export const reviewRequest = (runId: string, { calculation, lookAt }: Pick<RunCheck, 'calculation' | 'lookAt'>) =>
  step(runId, 'review', { calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) });

/** `knowsBooks`: somebody has said that they know whose pay the books show. `knowsOutOfDate`: and that something has changed since the review (`outOfDateAnswer`). */
export type Approval = { runId: string; netTotal: string; reviewedAt?: string | null; knowsBooks?: boolean; knowsOutOfDate?: boolean };
export const approveRequest = ({ runId, netTotal, reviewedAt, knowsBooks, knowsOutOfDate }: Approval) =>
  step(runId, 'approve', { expectedNetTotal: netTotal, ...(reviewedAt ? { reviewedAt } : {}), ...(knowsBooks ? { knowsBooks: true } : {}), ...(knowsOutOfDate ? { knowsOutOfDate: true } : {}) });
/** Whether the tick goes with the approval. A server that does not ask for it would refuse the whole request. `isRefused`: it has asked for it. */
export const outOfDateAnswer = ({ asksOutOfDate }: Pick<PayrollRun, 'asksOutOfDate'>, { knowsIt, isRefused }: { knowsIt: boolean; isRefused: boolean }): boolean => knowsIt && (asksOutOfDate === true || isRefused);
/** The refusal of an approval that does not say that the person knows of a change since the review. The window asks for it, and stays. */
export const asksWhetherKnown = (error: unknown): boolean => codeOf(error) === 'CHANGED_SINCE_REVIEW';

/** `status`: the one that was shown, for a run of the new payroll. `notPaidBy`: the bank files of which somebody has just said that they pay nobody; null for a run without payments. */
export const returnRequest = (runId: string, { reason, status, notPaidBy }: { reason: string; status: RunStatus | null; notPaidBy: readonly string[] | null }) =>
  step(runId, 'return', { reason, ...(status ? { status } : {}), ...(notPaidBy ? { notPaidBy } : {}) });
/** The server takes no shorter one. */
const MIN_REASON = 3;
export const reasonProblem = (reason: string): Record<string, string> => (reason.trim().length < MIN_REASON ? { reason: 'Write the reason in a few words' } : {});

/** The day on which the whole net pay of a run of the payroll of before left the bank. */
export type PaidOldRun = { reference: string; date: string };
/** The server takes no earlier day. */
export const FIRST_PAYROLL_DAY = '2000-01-01';
export function payOldProblems({ reference, date }: PaidOldRun, today: string): Record<string, string> {
  const day = !date ? 'Choose the payment date' : date > today ? 'The payment date cannot be in the future' : '';
  return { ...(reference.trim() ? {} : { reference: 'Type the bank reference' }), ...(day ? { date: day } : {}) };
}
/** `netTotal`: the one that was shown when the window opened, because that was compared with the bank. */
export const payOldRequest = (runId: string, { reference, date, netTotal }: PaidOldRun & { netTotal: string }) => step(runId, 'pay', { paymentReference: reference.trim(), paymentDate: date, expectedNetTotal: netTotal });

/** Gives out the payslips of these people: exactly those who were shown as without them. */
export const releaseRequest = (runId: string, employeeIds: readonly string[]) => step(runId, 'release', { employeeIds });

/** A line that is typed for one payslip of the payroll of before. */
export type TypedLine = { type: PartType; name: string; amount: string };
export const lineProblems = ({ name, amount }: TypedLine): Record<string, string> => ({
  ...(name.trim() ? {} : { name: 'Type a name for the line' }), ...(wrongAmount(amount) ? { amount: 'Type an amount above 0' } : {}),
});
/** The server takes this amount as a number. */
export const addLineRequest = (payslipId: string, { type, name, amount }: TypedLine): HrRequest => ({ path: `/payroll/payslips/${encodeURIComponent(payslipId)}/lines`, body: { name: name.trim(), type, amount: Number(sentAmount(amount)) }, isOne: true });
export const removeLineRequest = (lineId: string): HrRequest => ({ method: 'DELETE', path: `/payroll/payslips/lines/${encodeURIComponent(lineId)}`, isOne: true });

// What a refusal says.

/** The people without a payslip of whom the page did not know. */
export function notCalculatedIn(error: unknown): NotCalculated[] | null {
  const { notCalculated } = refusalDetails(error);
  return codeOf(error) === 'STAFF_NOT_CALCULATED' && Array.isArray(notCalculated) && notCalculated.length > 0 ? (notCalculated as NotCalculated[]) : null;
}
/** The newest check, which comes with the refusal when a point has changed since it was ticked. */
export function checkIn(error: unknown): RunCheck | null {
  const check = refusalDetails(error).check as Partial<RunCheck> | null | undefined;
  return codeOf(error) === 'FINDINGS_CHANGED' && Array.isArray(check?.lookAt) && Array.isArray(check.mustFix) ? (check as RunCheck) : null;
}
export const LIST_CHANGED = 'The run was not sent, because the list has changed. What is new has a mark. Look at it, then send the run again.';

export type LaterRun = { month: string; id?: string; ownerOnly: boolean; type?: RunType };
/** The later run that stands on this one already, when the server named it. An own run of the Owner can stand on one of HR: without a word about it, it is of the same kind. */
export function laterRunIn(error: unknown, isOwn: boolean): LaterRun | null {
  const run = refusalDetails(error).run as Partial<LaterRun> | null | undefined;
  return codeOf(error) === 'LATER_RUN_USES_IT' && typeof run?.month === 'string' && MONTH.test(run.month) ? { month: run.month, id: run.id, ownerOnly: run.ownerOnly ?? isOwn, type: run.type } : null;
}
export const laterRunLabel = (run: LaterRun) => (isOtherRun(run) ? 'Open the later run' : `Open ${run.ownerOnly ? 'your own run of ' : ''}${formatMonth(run.month)}`);

/** After these the run cannot be sent back any more: somebody moved it, paid somebody or has somebody paid by the bank, or it was approved meanwhile, which only the Owner takes back. So the window is over. */
export function movesOn(error: unknown): boolean {
  const { code, status } = describeError(error);
  return code === 'RUN_STATUS_CHANGED' || code === 'PAYMENTS_STARTED' || code === 'WITH_THE_BANK' || status === 403;
}

/** Why a step did not go through, for the page, as its window is gone by then. `not`: such as "The run was not approved." `look`: where one sees what became of it. */
export function stepProblem(error: unknown, { not, look }: { not: string; look: string }): string {
  if (saveEnd(error) === 'UNKNOWN') return `No answer came. ${look}`;
  const { message } = describeError(error, 'Try again.');
  return mayBeSaved(error) ? `${message} It may have gone through all the same. ${look}` : `${not} ${message}`;
}
export const APPROVING = { not: 'The run was not approved.', look: 'Look below whether the run is approved now.' };
/** Of an approval. When the total is another one by now, with both of them. */
export function approvalProblem(error: unknown, shown: Pick<Approval, 'netTotal'>): string {
  const now = refusalDetails(error).netTotal;
  const isOther = codeOf(error) === 'RUN_TOTAL_CHANGED' && typeof now === 'string' && paise(now) !== paise(shown.netTotal);
  return `${stepProblem(error, APPROVING)}${isOther ? ` You were shown ${rupees(shown.netTotal)} net, and it is ${rupees(String(now))} now.` : ''}`;
}
const PAYING = { not: 'The run was not marked as paid.', look: 'Look below whether the run is paid now, before you record it again.' };
/** Why a run of the payroll of before was not recorded as paid, once its window has to close. Null: the window stays, and what was typed with it. */
export function payOldProblem(error: unknown, { netTotal }: { netTotal: string }): string | null {
  const code = codeOf(error);
  if (code === 'RUN_TOTAL_CHANGED') return `${PAYING.not} Its net total was ${rupees(netTotal)} when you opened the window, and it has changed since. Compare the new total with what left the bank first.`;
  return code === 'RUN_STATUS_CHANGED' || mayBeSaved(error) ? stepProblem(error, PAYING) : null;
}
export const RELEASING = { not: 'The payslips were not released.', look: 'Look below which payslips are released now.' };
export const SENDING = { not: 'The run was not sent for review.', look: 'Look below whether the run is in review now.' };

/** After a lost answer the window of a typed line is closed, so that pressing again does not add it twice. */
export const LINE_LOST = 'No answer came, so the line may be there or not. Look at the lines below before you add it again.';

import type { HrRequest } from '@/lib/hr/answer-request';
import type { InBooks } from '@/lib/hr/payment-requests';
import { togetherOf } from '@/lib/hr/payment-text';
import type { RunPayment } from '@/lib/hr/run-types';

/**
 * Paying the salaries of an approved run from the company's own bank. This is the one place of payroll where money moves. Only the Owner is offered any
 * of it, and only while a bank is connected. The website's hooks/use-bank-pay and payroll/payments PayDialog and SettleDialog.
 */

/** `firstTime`: the open payments whose account was never paid from here. */
export type RunBank = { name: string; mayPay: boolean; firstTime: string[] };

/** The bank needs an account that can be read. */
export const canSend = ({ accountNow, problem }: Pick<RunPayment, 'accountNow' | 'problem'>) => accountNow !== null && problem === null;
/** Those of these payments that go to a new account. Each of them has to be checked. */
export const firstPaid = (payments: readonly RunPayment[], { firstTime }: Pick<RunBank, 'firstTime'>): RunPayment[] => payments.filter(({ id }) => firstTime.includes(id));

/** The server works out all payments of the run anew. */
const STEP_MS = 120_000;
/** Each payment goes with the account that was shown. `files`: those that the people leave by it, of each of which somebody has just said that it pays nobody. */
export function sendToBankRequest(runId: string, { payments, files, checked, inBooks }: { payments: readonly RunPayment[]; files: readonly { id: string }[]; checked: readonly RunPayment[]; inBooks: InBooks }): HrRequest {
  return {
    path: `/payroll/runs/${encodeURIComponent(runId)}/bank-release`, isOne: true, timeoutMs: STEP_MS,
    body: {
      payments: payments.flatMap(({ id, accountNow }) => (accountNow ? [{ id, bankAccountId: accountNow.id }] : [])), expectedTotal: togetherOf(payments),
      notPaidBy: files.map(({ id }) => id), firstTime: checked.map(({ id }) => id), ...inBooks,
    },
  };
}
export const TO_BANK = { not: 'These salaries were not sent to the bank.', look: 'Look at the list whether these salaries are with the bank, before you pay again.' };

// What the bank did, when the app cannot find it out.

export type Settled = 'PAID' | 'NOT_PAID';
export const SETTLE_LABEL: Record<Settled, string> = { PAID: 'The bank paid it', NOT_PAID: 'The bank did not pay it' };
/** While it waits for its approval at the bank, the bank can still pay it. */
export function settlesOf({ state, bank }: Pick<RunPayment, 'state' | 'bank'>, maySettle: boolean): Settled[] {
  if (!maySettle || state !== 'SENT') return [];
  return bank?.status === 'AT_BANK' ? ['PAID', 'NOT_PAID'] : bank?.status === 'AWAITING_APPROVAL' ? ['PAID'] : [];
}
type Said = { as: Settled; date: string; text: string };
export const settleProblems = ({ as, date, text }: Said, today: string): Record<string, string> => ({
  ...(!date ? { date: 'Choose a day.' } : date > today ? { date: 'The day cannot be after today.' } : {}), ...(as === 'NOT_PAID' && !text.trim() ? { text: 'Write how you know.' } : {}),
});
export const settleRequest = (paymentId: string, { as, date, text }: Said): HrRequest => ({
  path: `/payroll/payments/${encodeURIComponent(paymentId)}/bank-answer`, isOne: true, timeoutMs: STEP_MS,
  body: { as, date, ...(as === 'NOT_PAID' ? { reason: text.trim() } : text.trim() ? { reference: text.trim() } : {}) },
});
export const SETTLING = { not: 'It was not recorded.', look: 'Look at the list before you say it again.' };

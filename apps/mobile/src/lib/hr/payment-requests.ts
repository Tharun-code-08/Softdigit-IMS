import { describeError, refusalDetails } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import type { HrFileAsked } from '@/lib/hr/fetch-file';
import { togetherOf, type NotReady, type PaymentStep } from '@/lib/hr/payment-text';
import type { PaidHow } from '@/lib/hr/pay-types';
import { mayBeSaved } from '@/lib/hr/save-problem';
import { stepProblem } from '@/lib/hr/run-requests';
import type { RunPayment } from '@/lib/hr/run-types';

/**
 * What is sent about the payments of an approved run, and what a refusal says. Nothing here moves money. With each step goes what the person
 * was shown, and the server refuses when that is another thing by now. The website's hooks/use-run-payments and payroll/payments.
 */

/** The server works out all payments of the run anew for a step of them. */
const STEP_MS = 120_000;
const ofRun = (runId: string, name: string) => `/payroll/runs/${encodeURIComponent(runId)}/${name}`;
const idsOf = (some: readonly { id: string }[]) => some.map(({ id }) => id);

// Recording how people were paid.

/** FILE: by the bank file in which all of them stand. */
export type PaidWay = PaidHow | 'FILE';
/** The file that can have paid all of these people: only when everybody stands in the same one. */
export function oneFileOf(payments: readonly Pick<RunPayment, 'fileId'>[]): string | null {
  const first = payments[0]?.fileId ?? null;
  return payments.every(({ fileId }) => fileId === first) ? first : null;
}
/** As the server and the books name it. */
export const howOf = (way: PaidWay | ''): PaidHow | null => (way === 'FILE' ? 'BANK' : way || null);

export const WAYS: readonly { value: PaidHow; title: string }[] = [{ value: 'BANK', title: 'Bank transfer by hand' }, { value: 'UPI', title: 'UPI' }, { value: 'CHEQUE', title: 'Cheque' }, { value: 'CASH', title: 'Cash' }];
/** What the reference is. Cash has none. */
export const REFERENCES: Record<Exclude<PaidWay, 'CASH'>, string> = {
  FILE: 'The number that the bank gave the whole file.', BANK: 'The number from the bank.', UPI: 'The number from the UPI app.', CHEQUE: 'The number of the cheque.',
};
export const CASH_NOTE = "A shop that opens on all 365 days with the state's permission has to pay wages into a bank account.";

type Recorded = { way: PaidWay | ''; date: string; reference: string };
export function recordProblems({ way, date, reference }: Recorded, today: string): Record<string, string> {
  const day = !date ? 'Choose a day.' : date > today ? 'The day cannot be after today.' : '';
  return {
    ...(way ? {} : { way: 'Choose how it was paid.' }), ...(day ? { date: day } : {}),
    ...(way && way !== 'CASH' && !reference.trim() ? { reference: 'Type the reference.' } : {}),
  };
}
/** Only for a day on which the books are in use. `unpaidInBooks`: somebody has said that what is owed stands there already. */
export type InBooks = { booksAccountId?: string; unpaidInBooks?: true };
/** `payments`: as they were shown. `files`: those that they leave by it, of each of which somebody has just said that it pays nobody. */
export function recordRequest(runId: string, { payments, way, date, reference, files, inBooks }: Recorded & { payments: readonly RunPayment[]; files: readonly { id: string }[]; inBooks: InBooks }): HrRequest {
  const body = {
    ids: idsOf(payments), how: howOf(way), date, reference: way === 'CASH' ? null : reference.trim(), fileId: way === 'FILE' ? oneFileOf(payments) : null, notPaidBy: idsOf(files), expectedTotal: togetherOf(payments), ...inBooks,
  };
  return { path: ofRun(runId, 'payments'), body, isOne: true, timeoutMs: STEP_MS };
}
const slips = (count: number) => `${count} ${count === 1 ? 'payslip' : 'payslips'}`;
export const recordedText = (count: number, released: number | undefined) => `Recorded for ${count} ${count === 1 ? 'person' : 'people'}${released ? `, ${slips(released)} given out` : ''}`;

// A bank file.

export type FileFormat = 'xlsx' | 'csv';
export const FILE_FORMATS: readonly { value: FileFormat; title: string; body?: string }[] = [{ value: 'xlsx', title: 'Excel' }, { value: 'csv', title: 'CSV', body: 'Do not open and save it in Excel: long account numbers change there.' }];
/** `no`: the number that the file will have, so that a second press makes no second file. Each payment goes with the account that was shown. `otherwise`: its name when that of the server cannot be read. */
export function paymentFileRequest(runId: string, { format, no, lines, files, otherwise }: { format: FileFormat; no: number; lines: readonly RunPayment[]; files: readonly { id: string }[]; otherwise: string }): HrFileAsked {
  return {
    path: ofRun(runId, 'payment-file'), method: 'POST', otherwise,
    body: { format, no, payments: lines.flatMap(({ id, accountNow }) => (accountNow ? [{ id, bankAccountId: accountNow.id }] : [])), notPaidBy: idsOf(files), expectedTotal: togetherOf(lines) },
  };
}
/** Who cannot stand in the file, as the server says it once it has opened the numbers. */
export function notReadyIn(error: unknown): NotReady[] {
  const { people } = refusalDetails(error);
  return describeError(error).code === 'FILE_NOT_READY' && Array.isArray(people) ? (people as NotReady[]) : [];
}

// One payment.

export type PaymentChange = { step: PaymentStep; reason: string; date: string };
/** `paidOn`: the day of the payment that came back or was a mistake. */
export function changeProblems({ step, reason, date }: PaymentChange, { paidOn, today }: { paidOn: string; today: string }): Record<string, string> {
  const isUndo = step === 'CAME_BACK' || step === 'MISTAKE';
  return { ...(reason.trim() ? {} : { reason: 'Write why.' }), ...(isUndo && (!date || date < paidOn || date > today) ? { date: 'Choose a day from the payment to today.' } : {}) };
}
export function changeRequest(paymentId: string, { step, reason, date, files, booksAccountId }: PaymentChange & { files: readonly { id: string }[]; booksAccountId?: string }): HrRequest {
  const why = { reason: reason.trim() };
  const path = `/payroll/payments/${encodeURIComponent(paymentId)}`;
  const shared = { isOne: true as const, timeoutMs: STEP_MS };
  if (step === 'hold') return { path: `${path}/hold`, body: { ...why, notPaidBy: idsOf(files) }, ...shared };
  if (step === 'release') return { path: `${path}/release`, body: why, ...shared };
  return { path: `${path}/undo`, body: { ...why, as: step, date, ...(booksAccountId ? { booksAccountId } : {}) }, ...shared };
}

// What a refusal says.

/**
 * After these the list on the page was another one, so the window closes and the sentence stands above the new list. The last two: there is no bank to
 * pay from any more, and with it the window of it goes.
 */
const LIST_IS_OLD: ReadonlySet<string | undefined> = new Set([
  'PAYMENTS_CHANGED', 'FILES_CHANGED', 'ACCOUNT_CHANGED', 'RUN_TOTAL_CHANGED', 'RUN_STATUS_CHANGED', 'IN_A_FILE', 'PAYMENTS_STARTED', 'OWNER_ONLY', 'OWN_RECORD', 'BANK_NOT_CONNECTED', 'PAYROLL_OFF',
]);
type Said = { not: string; look: string };
export const RECORDING: Said = { not: 'The payment was not recorded.', look: 'Look at the list whether the payment is recorded, before you record it again.' };
export const MAKING: Said = { not: 'No file was made.', look: 'Look under Files whether it was made. A file that was made counts, also when you did not get it.' };
export const CHANGING: Said = { not: 'The payment was not changed.', look: 'Look at the list whether it is saved.' };
/**
 * Why a step about payments did not go through, for the page. Null: the window stays, with what was typed and the sentence of the server. It closes
 * after a lost answer too, so that nobody does it a second time before they have looked at the list. A payment that is not found is gone.
 */
export const paymentProblem = (error: unknown, said: Said): string | null => {
  const { code, status } = describeError(error);
  return LIST_IS_OLD.has(code) || status === 404 || mayBeSaved(error) ? stepProblem(error, said) : null;
};

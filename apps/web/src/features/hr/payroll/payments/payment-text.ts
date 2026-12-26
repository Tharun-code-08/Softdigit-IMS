import type { PaymentFile, PaymentHow, PaymentState, RunPayment } from '@/hooks/use-run-payments';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import type { StatusName } from '../../ui/status';
import { inOneLine } from '../../job/job-text';
import { isUnanswered } from '../month/unanswered';

export const HOW: Record<PaymentHow, string> = { BANK: 'Bank transfer', UPI: 'UPI', CHEQUE: 'Cheque', CASH: 'Cash' };
export const STATE: Record<PaymentState, StatusName> = { OPEN: 'pay-open', HELD: 'pay-held', PAID: 'pay-paid', CAME_BACK: 'pay-came-back', MISTAKE: 'pay-mistake' };
export const ONLY_HR_READS = 'Only the Owner and HR can read this.';

/** Added up in paise, because rupees with decimals do not add up exactly. */
export const sumOf = (payments: readonly Pick<RunPayment, 'amount'>[]) => (payments.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0) / 100).toFixed(2);

/** Those of the Owner alone have numbers of their own, so "file 1" can be two files. */
export function fileText(files: readonly PaymentFile[], id: string): string {
  const file = files.find((one) => one.id === id);
  if (!file) return 'another file';
  return `${file.own ? 'your own ' : ''}file ${file.no}`;
}

/** The files that these people stand in, each once, with who stands there. `paidBy`: the one that has just paid them. */
export function filesOf(payments: readonly RunPayment[], paidBy: string | null = null): { id: string; names: string[] }[] {
  const ids = [...new Set(payments.flatMap(({ state, fileId }) => (state === 'OPEN' && fileId && fileId !== paidBy ? [fileId] : [])))];
  return ids.map((id) => ({ id, names: payments.filter(({ fileId }) => fileId === id).map(({ employee }) => employee.name) }));
}
const NAMES = 5;
const named = (names: string[]) => (names.length > NAMES ? `${names.slice(0, NAMES).join(', ')} and ${names.length - NAMES} more` : inOneLine(names));
/** What somebody has to say before a person leaves a file. Otherwise the file can still be uploaded, and the person is paid twice. */
export const notPaidText = (names: string[], file: string) => `The bank did not pay ${named(names)} from ${file}, and will not. The file was never uploaded, or the bank refused this payment.`;

/** After these the list on the page was another one, so the window closes and the sentence stands above the new list. */
const LIST_IS_OLD = ['PAYMENTS_CHANGED', 'FILES_CHANGED', 'ACCOUNT_CHANGED', 'RUN_TOTAL_CHANGED', 'RUN_STATUS_CHANGED', 'IN_A_FILE', 'PAYMENTS_STARTED'];
/** What stopped a step. `isOld`: the window has to close. `lost`: what is said when no answer came, so that nobody does it a second time. */
export function refusalOf(error: unknown, lost: string): { text: string; isOld: boolean } {
  if (isUnanswered(error)) return { text: lost, isOld: true };
  return { text: getApiErrorMessage(error, 'That did not go through. Look at the list, then try again.'), isOld: LIST_IS_OLD.includes(getApiErrorCode(error) ?? '') };
}

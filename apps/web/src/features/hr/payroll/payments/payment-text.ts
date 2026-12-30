import type { FullRun } from '@/hooks/use-payroll';
import type { PaidEmployee, PaymentFile, PaymentAccount, PaymentHow, PaymentState, RunPayment } from '@/hooks/use-run-payments';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import type { StatusName } from '../../ui/status';
import { inOneLine } from '../../job/job-text';
import { kindInName, monthOf } from '../payroll-format';
import { isUnanswered } from '../month/unanswered';

export const HOW: Record<PaymentHow, string> = { BANK: 'Bank transfer', UPI: 'UPI', CHEQUE: 'Cheque', CASH: 'Cash' };
export const STATE: Record<PaymentState, StatusName> = { OPEN: 'pay-open', HELD: 'pay-held', SENT: 'pay-sent', PAID: 'pay-paid', CAME_BACK: 'pay-came-back', MISTAKE: 'pay-mistake' };
export const ONLY_HR_READS = 'Only the Owner and HR can read this.';

export const accountText = ({ ending, ifsc }: Pick<PaymentAccount, 'ending' | 'ifsc'>) => `ending ${ending}, ${ifsc}`;
/** The file pays to one account, and another one counts today. */
export const isOtherAccount = ({ fileId, account, accountNow }: Pick<RunPayment, 'fileId' | 'account' | 'accountNow'>) => fileId !== null && !!account && !!accountNow && account.id !== accountNow.id;

/** The name of a file when the server's cannot be read. Many of them lie in one folder, and the wrong one pays somebody twice. */
export function savedNameOf(run: Pick<FullRun, 'id' | 'type' | 'periodYear' | 'periodMonth'>, { no, own, format }: { no: number; own: boolean; format: string }): string {
  return `salaries-${monthOf(run)}${kindInName(run)}${own ? '-own' : ''}-file-${no}.${format}`;
}

/** Added up in paise, because rupees with decimals do not add up exactly. */
export const sumOf = (payments: readonly Pick<RunPayment, 'amount'>[]) => (payments.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0) / 100).toFixed(2);

export const capital = (text: string) => text[0].toUpperCase() + text.slice(1);
/** Those of the Owner alone have numbers of their own, so "file 1" can be two files. */
export function fileText(files: readonly PaymentFile[], id: string): string {
  const file = files.find((one) => one.id === id);
  if (!file) return 'another file';
  return `${file.own ? 'your own ' : ''}file ${file.no}`;
}

/** The files that these people stand in, each once, with who stands there. `paidBy`: the one that has just paid them. */
export function filesOf(payments: readonly RunPayment[], paidBy: string | null = null): { id: string; names: string[] }[] {
  const ids = [...new Set(payments.flatMap(({ state, fileId }) => (state === 'OPEN' && fileId && fileId !== paidBy ? [fileId] : [])))];
  return ids.map((id) => ({ id, names: payments.filter(({ state, fileId }) => state === 'OPEN' && fileId === id).map(({ employee }) => employee.name) }));
}
const NAMES = 5;
export const named = (names: string[]) => (names.length > NAMES ? `${names.slice(0, NAMES).join(', ')} and ${names.length - NAMES} more` : inOneLine(names));
/** The names of these people, with the employee number behind a name that somebody else of all who are `shown` has too. */
export function namesApart(people: readonly PaidEmployee[], shown: readonly PaidEmployee[]): string[] {
  const idsOf = new Map<string, Set<string>>();
  for (const { id, name } of [...people, ...shown]) idsOf.set(name, (idsOf.get(name) ?? new Set()).add(id));
  return people.map(({ name, employeeCode }) => (idsOf.get(name)!.size > 1 ? `${name} (${employeeCode})` : name));
}
/** What somebody has to say before a person leaves a file. Otherwise the file can still be uploaded, and the person is paid twice. */
export const notPaidText = (names: string[], file: string) => `The bank did not pay ${named(names)} from ${file}, and will not. The file was never uploaded, or the bank refused this payment.`;

/** After these the list on the page was another one, so the window closes and the sentence stands above the new list. */
const LIST_IS_OLD = ['PAYMENTS_CHANGED', 'FILES_CHANGED', 'ACCOUNT_CHANGED', 'RUN_TOTAL_CHANGED', 'RUN_STATUS_CHANGED', 'IN_A_FILE', 'PAYMENTS_STARTED', 'OWNER_ONLY', 'OWN_RECORD', 'BANK_NOT_CONNECTED'];
/** What stopped a step. `isOld`: the window has to close. `lost`: what is said when no answer came, so that nobody does it a second time. */
export function refusalOf(error: unknown, lost: string): { text: string; isOld: boolean } {
  if (isUnanswered(error)) return { text: lost, isOld: true };
  return { text: getApiErrorMessage(error, 'That did not go through. Look at the list, then try again.'), isOld: LIST_IS_OLD.includes(getApiErrorCode(error) ?? '') };
}

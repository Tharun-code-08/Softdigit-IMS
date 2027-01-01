import { describeError } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import { CHANGE_WORDS, isMistake, leftText, otherText } from '@/lib/hr/change-words';
import { formatDate } from '@/lib/hr/dates';
import type { Fact } from '@/lib/hr/employee-record';
import { bankPath, salaryPath } from '@/lib/hr/hr-pages';
import type { PayChange } from '@/lib/hr/pay-types';

/** The page with the changes that wait for the Owner, and the yes or no. The website's payroll/changes/PayChangesPage; the sentences stand in lib/hr/change-words. */

export const WAITING_WORDS = {
  about: 'Changes of pay and accounts that count only once the Owner has said yes.',
  none: 'Nothing waits for you.',
  noneYet: 'When HR changes pay or an account and it has to wait, it stands here.',
  yes: 'Yes, change it',
  no: 'Say no',
  writeWhyNot: 'Write why not.',
  whoReads: 'HR reads it on the page of the person for 30 days, and in the change history.',
  /** After a lost answer. The list is read again then, and the window goes by it. */
  noAnswer: 'No answer came back, so it may be decided or not. Press the button again: nothing is decided twice.',
};

/** Said with a refusal after a lost answer: the try before can be what changed it. */
export const OWN_CHANGE = 'That can be your own change, for which no answer came back.';

const isAccount = ({ kind }: PayChange) => kind === 'BANK' || kind === 'UPI';
/** What is now and what would be. Of pay that ends the last day, and of a mistake the day it began. */
export const changeFacts = (change: PayChange): Fact[] => [
  ['Now', change.now],
  ['New', change.next],
  [change.kind === 'PAY_END' && !isMistake(change) ? 'Last day' : 'From', formatDate(change.day)],
  ...(change.until ? [['To', formatDate(change.until)] satisfies Fact] : []),
];
/** What the request itself does not say: that the person has left, and what a yes does to other pay. `warns`: other pay becomes another one. */
export function moreToKnow(change: PayChange): { text: string; warns: boolean }[] {
  const left = leftText(change);
  return [...(left ? [{ text: left, warns: false }] : []), ...change.others.map((other) => ({ text: otherText(other), warns: other.effect !== 'STAYS' }))];
}
/** The page with the pay or the account that it is about. */
export const changedPage = (change: PayChange) => (isAccount(change) ? { title: 'Bank and pay', to: bankPath(change.employee.id) } : { title: 'Salary', to: salaryPath(change.employee.id) });

const pathOf = ({ id }: PayChange, step: string) => `/payroll/changes/${encodeURIComponent(id)}/${step}`;
/** `seen` says what the yes was for: when it does something else to the pay by then, the server refuses it. */
export const yesRequest = (change: PayChange): HrRequest => ({ path: pathOf(change, 'confirm'), body: { seen: change.seen } });
export const noRequest = (change: PayChange, reason: string): HrRequest => ({ path: pathOf(change, 'refuse'), body: { reason: reason.trim() } });

/**
 * Whether a window can still decide about what it was opened with. `listed`: the changes as they were last read. Null: it can. An account
 * has no `seen`: another one for the same way is another change.
 */
export function outdatedText(opened: PayChange, listed: readonly PayChange[]): string | null {
  const now = listed.find(({ id }) => id === opened.id);
  if (!now) return CHANGE_WORDS.decided;
  return now.seen === opened.seen ? null : CHANGE_WORDS.looksDifferent;
}

/** Why there is nothing left to do in a window, which closes then: the list behind it is read again already. Null for every other refusal. */
export function overText(error: unknown): string | null {
  const { code } = describeError(error);
  return code === 'CHANGE_DECIDED' ? CHANGE_WORDS.decided : code === 'CHANGE_LOOKS_DIFFERENT' ? CHANGE_WORDS.looksDifferent : null;
}

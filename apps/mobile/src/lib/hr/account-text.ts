import type { HrRequest } from '@/lib/hr/answer-request';
import { CHANGE_WORDS } from '@/lib/hr/change-words';
import { formatDate } from '@/lib/hr/dates';
import type { AccountLine, AccountWay, BankAccounts } from '@/lib/hr/employee-pay-types';
import type { Employee } from '@/lib/hr/employee-types';
import { dayOf } from '@/lib/hr/job-text';
import type { PayChange } from '@/lib/hr/pay-types';

/** Where the salary of a person goes, and entering another account or UPI ID from a day on. The website's features/hr/accounts. */

export const WAYS: readonly AccountWay[] = ['BANK', 'UPI'];
export const ACCOUNT_WORDS: Record<AccountWay, { title: string; enter: string; one: string; none: string; saved: string }> = {
  BANK: { title: 'Bank account', enter: 'Enter an account', one: 'account', none: 'No account', saved: 'Account saved' },
  UPI: { title: 'UPI ID', enter: 'Enter a UPI ID', one: 'UPI ID', none: 'No UPI ID', saved: 'UPI ID saved' },
};
export const BANK_WORDS = {
  own: 'These are your own bank details. Only the Owner can change them.',
  saidYes: 'Said yes to the bank text.',
  noYes: 'This person has not said yes to the bank text of the privacy notice.',
  howYes: 'They answer in the phone app, or you record "Signed on paper" under Login and phones. Then an account can be entered here.',
  nothingSaved: 'No account is saved. This person can be paid by cheque or cash.',
  notListed: 'An older number is not in the list yet. Reload the page a little later.',
  noneToday: 'None today.',
  fullLater: 'The full number can be shown a little later.',
  justChanged: 'The account has just changed. Look at it again first.',
  staysOut: 'It does not start. What counts until then goes on.',
  takenBack: 'Taken back',
};

/** A line without anything says that there is none from its day. */
export const isNone = ({ holder, account, ifsc, upi }: AccountLine) => !(holder || account || ifsc || upi);
/** What waits for the Owner, of one way. */
export const waitingOf = (way: AccountWay, changes: readonly PayChange[] = []) => changes.filter(({ kind, refused }) => kind === way && !refused);
/** An account from before can be there in parts only. */
export const accountText = (line: AccountLine) => [line.account, line.holder, line.ifsc, line.upi].filter(Boolean).join(', ') || ACCOUNT_WORDS[line.way].none;
export const enteredText = ({ by, at }: AccountLine) => (by ? `Entered by ${by} on ${formatDate(dayOf(at))}.` : 'Taken over from the record of the person.');
export const startsText = (line: AccountLine) => `${line.from ? `From ${formatDate(line.from)}` : 'From before'}: ${accountText(line)}`;

type InRecord = Pick<Employee, 'bankAccountName' | 'bankAccountNumber' | 'bankIfsc'>;
/**
 * Whether the full number, which comes from the record of the person, is surely the one of this line: both say the same, and on the first
 * day of a line that was entered ahead, the one before it differs in what is shown.
 */
export function isInRecord(line: AccountLine, lines: readonly AccountLine[], record: InRecord, today: string): boolean {
  if (line.account !== record.bankAccountNumber || line.holder !== (record.bankAccountName || null) || line.ifsc !== (record.bankIfsc || null)) return false;
  const isFirstDay = line.from === today && dayOf(line.at) < today;
  return !lines.some((other) => other.id !== line.id && other.account === line.account
    // On a page that was opened before its day, a line still says that it is coming.
    && (other.state === 'COMING' ? other.from !== null && other.from <= today : isFirstDay && other.holder === line.holder && other.ifsc === line.ifsc));
}
/** The record has a number and no line has one: it is taken over a little later. */
export const isUnlisted = (lines: readonly AccountLine[], record: InRecord) => !!record.bankAccountNumber && lines.every(({ account }) => !account);
/** Whether a full number ends as the masked one says. */
export const endsLike = (full: string, masked: string) => full.endsWith(masked.replace(/^•+ ?/, ''));
/** Whether a full number that the server just sent belongs to the line it was asked for. `now`: the accounts as they were read after it, so whatever was changed before is in them. */
export const isNumberOf = (line: AccountLine, full: string, now: readonly AccountLine[], record: InRecord, today: string): boolean =>
  line.account !== null && endsLike(full, line.account) && now.some(({ id, state }) => id === line.id && state === 'CURRENT') && isInRecord(line, now, record, today);

/** What counts today and what comes, of one way, the newest first. */
export const notPast = (way: AccountWay, lines: readonly AccountLine[]) => lines.filter((line) => line.way === way && line.state !== 'PAST');
/** What can be entered: null: nothing. Without the yes of the person an account can only be ended, and what waits taken back. */
export function enterLabel(way: AccountWay, { canChange, yes, lines, changes }: BankAccounts): string | null {
  const { enter, none } = ACCOUNT_WORDS[way];
  if (!canChange) return null;
  if (yes !== 'MISSING') return enter;
  return notPast(way, lines).some((line) => !isNone(line)) || waitingOf(way, changes).length > 0 ? `${none} from a day` : null;
}

/** `ends`: there is none from that day. */
export type AccountForm = { from: string; ends: boolean; holder: string; account: string; ifsc: string; upi: string };
export const accountFormOf = ({ yes }: BankAccounts, today: string): AccountForm => ({ from: today, ends: yes === 'MISSING', holder: '', account: '', ifsc: '', upi: '' });
type AccountField = 'holder' | 'account' | 'ifsc' | 'upi';
export const ACCOUNT_FIELDS: Record<AccountWay, readonly AccountField[]> = { BANK: ['holder', 'account', 'ifsc'], UPI: ['upi'] };
/** What is said beside a field that was left empty. */
const EMPTY: Record<AccountField, string> = {
  holder: 'Type the name on the account.',
  account: 'Type the full account number.',
  ifsc: 'An IFSC code has 11 characters, such as HDFC0000123.',
  upi: 'A UPI ID looks like name@bank.',
};
export const accountProblems = (way: AccountWay, form: AccountForm): Record<string, string> => ({
  ...(form.from ? {} : { from: 'Choose a day.' }),
  ...(form.ends ? {} : Object.fromEntries(ACCOUNT_FIELDS[way].filter((field) => !form[field].trim()).map((field) => [field, EMPTY[field]]))),
});

/** What the window about one way says and offers, for the day that is typed. */
export function accountWindow(way: AccountWay, { yes, lines, changes, waits }: BankAccounts, { from, ends }: Pick<AccountForm, 'from' | 'ends'>) {
  const { one } = ACCOUNT_WORDS[way];
  const ofWay = notPast(way, lines);
  const canOnlyEnd = yes === 'MISSING';
  // Where there is none on that day, "none" only takes something back, and that needs no yes.
  const holds = ofWay.find((line) => !line.from || line.from <= from);
  const needsYes = !ends || (holds !== undefined && !isNone(holds));
  const before = ofWay.find((line) => !line.from || line.from < from);
  const coming = ofWay.filter((line) => from !== '' && line.from !== null && line.from > from);
  const next = coming[coming.length - 1]?.from;
  const isReplaced = ofWay.some((line) => line.state === 'COMING' && line.from === from);
  return {
    canOnlyEnd,
    /** "None" also takes back what waits. */
    offersNone: !canOnlyEnd && (ofWay.some((line) => !isNone(line)) || waitingOf(way, changes).length > 0),
    waitsForOwner: waits === true && needsYes,
    dayHelp: [
      isReplaced ? 'This takes the place of what is entered for that day.' : 'Today, or a later day within a year.',
      !isReplaced && before && !isNone(before) && `The ${one} before stays in use until then.`,
      next && `What starts on ${formatDate(next)} stays.`,
    ].filter(Boolean).join(' '),
  };
}

const accountsPath = (employeeId: string) => `/payroll/employees/${encodeURIComponent(employeeId)}/bank-accounts`;
export const accountRequest = (employeeId: string, way: AccountWay, form: AccountForm, version: number): HrRequest => ({
  path: accountsPath(employeeId),
  body: { way, from: form.from, version, ...Object.fromEntries(ACCOUNT_FIELDS[way].map((field) => [field, form.ends ? null : form[field].trim()])) },
});
export const takeBackAccountRequest = (employeeId: string, { id }: AccountLine, version: number): HrRequest =>
  ({ method: 'DELETE', path: `${accountsPath(employeeId)}/${encodeURIComponent(id)}`, params: { version } });

/**
 * What a save came to. The version stays the same when nothing was different, and also when the change waits for the Owner. `waits` of
 * the answer says only whether a change by this person would wait.
 */
export function accountSaved(way: AccountWay, { from, ends }: AccountForm, versionBefore: number, { version, changes, takenBack }: BankAccounts): string {
  const { none, saved } = ACCOUNT_WORDS[way];
  // Also one that this page did not know of.
  if (takenBack) return CHANGE_WORDS.takenBack;
  if (waitingOf(way, changes).length > 0) return CHANGE_WORDS.sent;
  return version !== versionBefore ? `${ends ? none : saved} from ${formatDate(from)}` : `Nothing was changed. The same is saved for ${formatDate(from)} already.`;
}

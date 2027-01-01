import { formatDate } from '@/lib/hr/dates';
import { dayOf } from '@/lib/hr/job-text';
import type { OtherPay, PayChange } from '@/lib/hr/pay-types';

/** Every word about a change of pay or of an account that waits for the Owner, the odd cases too. The website's features/hr/payroll/change-words. */
export const CHANGE_WORDS = {
  /** After saving, in place of what was saved. */
  sent: 'Sent to the Owner',
  /** Before saving. */
  before: (what: 'amount' | 'account') => `The Owner has to say yes. Until then the old ${what} counts.`,
  /** After saving what counts already, while something else waited. */
  takenBack: 'The change that was waiting is taken back.',
  /** Before a part is typed in another way. */
  partEnds: 'Whatever waits for the Owner with this part ends. Ask for it again afterwards.',
  /** In place of what only the Owner can change for everybody who has a part. */
  onlyOwnerForAll: 'Every change of pay waits for the Owner here, and people have this part in their pay. So only the Owner can change its kind, how it is typed, whether unpaid days reduce it, and how it counts for PF, ESI and the taxes.',
  waits: 'Waits for the Owner:',
  refusedOn: (day: string) => `The Owner said no on ${day}.`,
  about: 'It was about:',
  /** Pay counts from the day that was asked for. An account does not. */
  accountDayHasPassed: 'That day has passed, so it starts on the day of the yes.',
  /** A newer change took its place, somebody took it back, or another Owner was faster. */
  decided: 'This is decided already, or a newer change took its place.',
  /** Other pay of the person is another one than on the page. */
  looksDifferent: 'Something else about this pay changed meanwhile. Look at it again before you say yes.',
  saidYes: 'Changed',
  saidNo: 'Refused',
  staysAsItIs: 'What counts now goes on.',
  bankOfPerson: 'Bank details of this person wait for the Owner.',
  bankSaved: (saved: string) => `${saved}. The bank details wait for the Owner.`,
};

/** "Basic pay, ₹20,000 a month from 1 Jan 2027" */
function whatText(change: PayChange): string {
  const { kind, part, now, next, day } = change;
  if (kind !== 'PAY_END') return `${part ? `${part}, ` : ''}${next} from ${formatDate(day)}`;
  return isMistake(change) ? `${part}, ${now} from ${formatDate(day)}, taken out as a mistake` : `${part}, ${now}, ends on ${formatDate(day)}`;
}

const isAccount = ({ kind }: PayChange) => kind === 'BANK' || kind === 'UPI';
/** Only an account whose first day has passed starts later than it was asked for. */
export const isLateAccount = (change: PayChange, today: string) => isAccount(change) && change.day < today;

/** What is changed: "Basic pay", "Bank account" */
export const whatOf = ({ kind, part }: PayChange) => (kind === 'BANK' ? 'Bank account' : kind === 'UPI' ? 'UPI ID' : part ?? '');
/** "Asha Rao (EMP-00012)": two people can have the same name. */
const personOf = ({ employee: { name, employeeCode } }: PayChange) => `${name} (${employeeCode})`;
/** "Basic pay of Asha Rao (EMP-00012)" */
export const titleOf = (change: PayChange) => `${whatOf(change)} of ${personOf(change)}`;
/** "Left on 31 Jan 2027." Null for somebody who works here. */
export const leftText = ({ employee: { left } }: PayChange) => left && (left.on ? `Left on ${formatDate(left.on)}.` : 'Has left.');
/** Taken out as if it had never been there. Then the day is the first one of the pay. */
export const isMistake = ({ kind, next }: PayChange) => kind === 'PAY_END' && next !== 'Ends';

/** What there is instead of an amount or an account, in the words of the server. */
const NOTHING: ReadonlySet<string> = new Set(['None', 'No account', 'No UPI ID']);

/** What a yes does, asked once more before it. */
export function yesText(change: PayChange, today: string): string {
  const { kind, next, day, now, until } = change;
  const before = now && !NOTHING.has(now) ? now : null;
  if (isAccount(change)) {
    const from = isLateAccount(change, today) ? 'today' : formatDate(day);
    return `From ${from} ${until ? `to ${formatDate(until)}` : 'on'} the ${kind === 'BANK' ? 'bank account' : 'UPI ID'} of ${personOf(change)} is: ${next}.${before ? ` Before: ${before}.` : ''}`;
  }
  const what = titleOf(change);
  if (kind === 'PAY_END') return isMistake(change) ? `${what}, ${now} from ${formatDate(day)}, is taken out as a mistake, and is never paid.` : `${what}, ${now}, ends on ${formatDate(day)}.`;
  return `From ${formatDate(day)} ${until ? `to ${formatDate(until)}` : 'on'} ${what} is ${next}${before ? ` in place of ${before}` : ''}.`;
}

/** What a yes means for other pay of the same part. */
export function otherText({ pay, from, until, effect }: OtherPay): string {
  const what = `${pay} from ${formatDate(from)}`;
  const span = `${what}${until ? ` to ${formatDate(until)}` : ''}`;
  if (effect === 'TAKEN_OUT') return `${span} is taken out and does not count any more.`;
  if (effect === 'STAYS') return `${span} stays as it is.`;
  // The server always sends the day with it.
  if (effect === 'END_LOST') return `${what} was to end on ${formatDate(until ?? from)}. The new pay goes on after that day.`;
  if (effect === 'COMES_BACK') return `${span} counts again.`;
  return until ? `${what} then ends on ${formatDate(until)}.` : `${what} then goes on without a last day.`;
}

const reasonText = (reason: string | null) => (reason ? ` Reason: ${reason}` : '');

/** "Meena Iyer, 24 Dec 2026. Reason: Raise" */
export const askedText = ({ by, at, reason }: PayChange) => `${by}, ${formatDate(dayOf(at))}.${reasonText(reason)}`;

export function changeText(change: PayChange, today: string): string {
  const { refused } = change;
  const asked = `${whatText(change)}. ${askedText(change)}`;
  if (refused) return `${CHANGE_WORDS.refusedOn(formatDate(dayOf(refused.at)))}${reasonText(refused.reason.replace(/\.$/, ''))}. ${CHANGE_WORDS.about} ${asked}`;
  return `${CHANGE_WORDS.waits} ${asked}${isLateAccount(change, today) ? ` ${CHANGE_WORDS.accountDayHasPassed}` : ''}`;
}

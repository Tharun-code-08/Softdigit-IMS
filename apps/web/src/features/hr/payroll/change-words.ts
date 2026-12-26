import type { PayChange } from '@/hooks/use-pay-changes';
import { formatDate } from '../data/dates';
import { dayOf } from '../job/job-text';

/** Every word about a change that waits for the Owner stands here, the odd cases too. */
export const CHANGE_WORDS = {
  /** After saving, in place of what was saved. */
  sent: 'Sent to the Owner',
  /** Before saving. */
  before: (what: 'amount' | 'account') => `The Owner has to say yes. Until then the old ${what} counts.`,
  /** After saving what counts already, while something else waited. */
  takenBack: 'The change that was waiting is taken back.',
  /** Before a part is typed in another way. */
  partEnds: 'Whatever waits for the Owner with this part ends. Ask for it again afterwards.',
  waits: 'Waits for the Owner:',
  refusedOn: (day: string) => `The Owner said no on ${day}.`,
  about: 'It was about:',
  /** Pay counts from the day that was asked for. An account does not. */
  accountDayHasPassed: 'That day has passed, so it starts on the day of the yes.',
  /** A newer change took its place, somebody took it back, or another Owner was faster. */
  decided: 'This is decided already, or a newer change took its place.',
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
export const whatOf = ({ kind, part }: PayChange) => (kind === 'BANK' ? 'Bank account' : kind === 'UPI' ? 'UPI ID' : part);
/** "Basic pay of Asha Rao" */
export const titleOf = (change: PayChange) => `${whatOf(change)} of ${change.employee.name}`;
/** Taken out as if it had never been there. Then the day is the first one of the pay. */
export const isMistake = ({ kind, next }: PayChange) => kind === 'PAY_END' && next !== 'Ends';

/** What there is instead of an amount or an account, in the words of the server. */
const NOTHING = new Set(['None', 'No account', 'No UPI ID']);

/** What a yes does, asked once more before it. */
export function yesText(change: PayChange, today: string): string {
  const { kind, next, day, now, employee } = change;
  const before = now && !NOTHING.has(now) ? now : null;
  if (isAccount(change)) {
    const from = isLateAccount(change, today) ? 'today' : formatDate(day);
    return `From ${from} on the ${kind === 'BANK' ? 'bank account' : 'UPI ID'} of ${employee.name} is: ${next}.${before ? ` Before: ${before}.` : ''}`;
  }
  const what = titleOf(change);
  if (kind === 'PAY_END') return isMistake(change) ? `${what}, ${now} from ${formatDate(day)}, is taken out as a mistake, and is never paid.` : `${what}, ${now}, ends on ${formatDate(day)}.`;
  return `From ${formatDate(day)} on ${what} is ${next}${before ? ` in place of ${before}` : ''}.`;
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

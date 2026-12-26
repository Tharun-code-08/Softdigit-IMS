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
  bankOfPerson: 'Bank details of this person wait for the Owner.',
  bankSaved: (saved: string) => `${saved}. The bank details wait for the Owner.`,
};

/** "Basic pay, ₹20,000 a month from 1 Jan 2027" */
function whatText({ kind, part, next, day }: PayChange): string {
  if (kind !== 'PAY_END') return `${part ? `${part}, ` : ''}${next} from ${formatDate(day)}`;
  // Of a mistake the day is the one before it started, and says nothing.
  return next === 'Ends' ? `${part} ends on ${formatDate(day)}` : `${part}, ${next.charAt(0).toLowerCase()}${next.slice(1)}`;
}

const reasonText = (reason: string | null) => (reason ? ` Reason: ${reason}` : '');

export function changeText(change: PayChange, today: string): string {
  const { kind, refused, day, by, at, reason } = change;
  const asked = `${whatText(change)}. ${by}, ${formatDate(dayOf(at))}.${reasonText(reason)}`;
  if (refused) return `${CHANGE_WORDS.refusedOn(formatDate(dayOf(refused.at)))}${reasonText(refused.reason.replace(/\.$/, ''))}. ${CHANGE_WORDS.about} ${asked}`;
  const isLateAccount = (kind === 'BANK' || kind === 'UPI') && day < today;
  return `${CHANGE_WORDS.waits} ${asked}${isLateAccount ? ` ${CHANGE_WORDS.accountDayHasPassed}` : ''}`;
}

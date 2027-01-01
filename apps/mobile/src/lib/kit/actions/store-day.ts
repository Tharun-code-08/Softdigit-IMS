import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing, type StepRules } from '@/lib/kit/step-rules';
import { overOrShort } from '@/lib/pos/cash-count';

export type StoreDayFacts = {
  id: string;
  status: string;
  submittedById: string | null;
  /** The cash that was counted. */
  actualCash: string | number | null;
  /** What it was over (above 0) or short. */
  variance?: string | number | null;
  shifts: readonly { status: string }[];
};
export type StoreDayAction = 'submit' | 'approve' | 'complete' | 'send-back';

/** Sending in a count: done only with one's own count, or a colleague's would pass for it. */
export const submittedAs = (cash: number, personId: string) => (day: StoreDayFacts | null): Standing => {
  if (day === null || day.status === 'DRAFT' || day.status === 'REJECTED') return 'open';
  return day.submittedById === personId && Number(day.actualCash) === cash ? 'done' : 'other';
};
export const SUBMITTED_BY_ANOTHER = 'This day was already submitted by somebody else. What they counted stands here.';

/** A shop, with its store day of today once that has been started. */
export type ShopToday = { id: string; day: { openingCash: string | number } | null };
/** Starting the day makes its record, so it is a step on the shop. `cash`: null where it was left to the server. There is one day, whoever starts it. */
export const startedAs = (cash: number | null) => (shop: ShopToday | null): Standing => {
  if (!shop?.day) return 'open';
  return cash === null || Number(shop.day.openingCash) === cash ? 'done' : 'other';
};
export const STARTED_BY_ANOTHER = 'Today was already started, with other cash at opening. What was entered then stands here.';
/** `stands` comes from `startedAs`. */
export const START_DAY: StepRules<ShopToday> = { done: () => 'Today’s closing started', other: STARTED_BY_ANOTHER, isRepeatable: true };

const write = needs('shop:write');
function completeText({ variance }: StoreDayFacts): string {
  const difference = overOrShort(Number(variance ?? 0));
  return difference === null ? 'The day is closed.' : `The day is closed, and the cash ${difference} goes into the books.`;
}
/** An owner or an admin who did not count it. */
const decides = ({ status, submittedById }: StoreDayFacts, me: { id: string; role: string }) => status === 'PENDING_APPROVAL' && submittedById !== me.id && (me.role === 'OWNER' || me.role === 'ADMIN');

export const STORE_DAY_ACTIONS: readonly RecordAction<StoreDayFacts, StoreDayAction>[] = [
  // `stands` of this one comes from `submittedAs`, once the count is typed.
  {
    id: 'submit',
    label: 'Submit for approval',
    icon: 'paper-plane-outline',
    when: ({ status, shifts }) => (status === 'DRAFT' || status === 'REJECTED') && shifts.every((shift) => shift.status !== 'OPEN'),
    may: write,
    step: { done: () => 'Submitted for approval', stands: inState('PENDING_APPROVAL', 'APPROVED', 'COMPLETED'), other: SUBMITTED_BY_ANOTHER, isRepeatable: true },
  },
  { id: 'approve', label: 'Approve', icon: 'checkmark', when: (day, { me }) => decides(day, me), may: write, step: { done: () => 'Closing approved', stands: inState('APPROVED', 'COMPLETED') } },
  {
    id: 'complete',
    label: 'Complete the day',
    icon: 'lock-closed-outline',
    when: ({ status }) => status === 'APPROVED',
    may: write,
    step: {
      ask: (day) => ({ title: 'Complete the day?', message: completeText(day), confirmLabel: 'Complete the day' }),
      done: () => 'Day completed',
      stands: inState('COMPLETED'),
    },
  },
  { id: 'send-back', label: 'Send back', icon: 'arrow-undo-outline', tone: 'danger', when: (day, { me }) => decides(day, me), may: write, step: { done: () => 'Sent back to count again', stands: inState('REJECTED'), isRepeatable: true } },
];

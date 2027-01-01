import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing } from '@/lib/kit/step-rules';

export type StoreDayFacts = {
  id: string;
  status: string;
  submittedById: string | null;
  /** The cash that was counted. */
  actualCash: string | number | null;
  shifts: readonly { status: string }[];
};
export type StoreDayAction = 'submit' | 'approve' | 'complete' | 'send-back';

/** Sending in a count: done only with one's own count, or a colleague's would pass for it. */
export const submittedAs = (cash: number, personId: string) => (day: StoreDayFacts | null): Standing => {
  if (day === null || day.status === 'DRAFT' || day.status === 'REJECTED') return 'open';
  return day.submittedById === personId && Number(day.actualCash) === cash ? 'done' : 'other';
};
export const SUBMITTED_BY_ANOTHER = 'This day was already submitted by somebody else. What they counted stands here.';

const write = needs('shop:write');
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
      ask: () => ({ title: 'Complete the day?', message: 'The day is closed, and what the cash was over or short goes into the books.', confirmLabel: 'Complete the day' }),
      done: () => 'Day completed',
      stands: inState('COMPLETED'),
    },
  },
  { id: 'send-back', label: 'Send back', icon: 'arrow-undo-outline', tone: 'danger', when: (day, { me }) => decides(day, me), may: write, step: { done: () => 'Sent back to count again', stands: inState('REJECTED'), isRepeatable: true } },
];

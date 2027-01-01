import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing } from '@/lib/kit/step-rules';

export type ShiftFacts = { id: string; status: string; actualCash: string | number | null; closedById?: string | null };
export type ShiftAction = 'close';

/** Closing it with a count: done only with one's own count, or a colleague's would pass for it. */
export const closedAs = (cash: number, personId: string) => (shift: ShiftFacts | null): Standing => {
  if (shift?.status !== 'CLOSED') return 'open';
  return shift.closedById === personId && Number(shift.actualCash) === cash ? 'done' : 'other';
};
export const CLOSED_BY_ANOTHER = 'This shift was already closed by somebody else. What they counted stands here.';

export const POS_SHIFT_ACTIONS: readonly RecordAction<ShiftFacts, ShiftAction>[] = [
  // `stands` comes from `closedAs`, once the count is typed.
  { id: 'close', label: 'Close shift', icon: 'lock-closed-outline', when: ({ status }) => status === 'OPEN', may: needs('shop:write'), step: { done: () => 'Shift closed', stands: inState('CLOSED'), other: CLOSED_BY_ANOTHER } },
];

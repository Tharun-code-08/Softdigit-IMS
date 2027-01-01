import { needs, type RecordAction } from '@/lib/kit/actions';
import { inState, type Standing, type StepRules } from '@/lib/kit/step-rules';

export type ShiftFacts = { id: string; status: string; actualCash: string | number | null; closedById?: string | null };
export type ShiftAction = 'close';

/** Closing it with a count: done only with one's own count, or a colleague's would pass for it. */
export const closedAs = (cash: number, personId: string) => (shift: ShiftFacts | null): Standing => {
  if (shift?.status !== 'CLOSED') return 'open';
  return shift.closedById === personId && Number(shift.actualCash) === cash ? 'done' : 'other';
};
export const CLOSED_BY_ANOTHER = 'This shift was already closed by somebody else. What they counted stands in the store closing of the day.';

/** A till, with the shift that is open on it. */
export type TillFacts = { id: string; shift: { openedById?: string | null; openingCash: string | number } | null };
/** Opening a shift makes its record, so it is a step on the till. It is one's own only with the same cash and the same person. */
export const openedAs = (cash: number, personId: string) => (till: TillFacts | null): Standing => {
  if (!till?.shift) return 'open';
  return till.shift.openedById === personId && Number(till.shift.openingCash) === cash ? 'done' : 'other';
};
/** `stands` comes from `openedAs`. A till is opened again and again. */
export const OPEN_SHIFT: StepRules<TillFacts> = { done: () => 'Shift opened', other: 'Somebody else has opened a shift on this till meanwhile. It stands here.', isRepeatable: true };

export const POS_SHIFT_ACTIONS: readonly RecordAction<ShiftFacts, ShiftAction>[] = [
  // `stands` comes from `closedAs`, once the count is typed.
  { id: 'close', label: 'Close shift', icon: 'lock-closed-outline', when: ({ status }) => status === 'OPEN', may: needs('shop:write'), step: { done: () => 'Shift closed', stands: inState('CLOSED'), other: CLOSED_BY_ANOTHER } },
];

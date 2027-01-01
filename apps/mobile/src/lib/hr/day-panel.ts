import type { AskedCorrection, Corrected, Correction, Day, Punch } from '@/lib/hr/attendance-types';
import { firstOpenDay } from '@/lib/hr/dates';
import type { ExtraAsk } from '@/lib/hr/extra-steps';
import type { LeavePart } from '@/lib/hr/leave-types';

/** What the page of a day works out, from the website's features/hr/attendance/DayDrawer. */

/** The window over the page. */
export type DayAsk =
  | { what: 'TIMES' | 'RESULT' | 'KEEP' | 'KEEP_LEAVE' | 'KEEP_LOCKED' | 'RECORD_LEAVE' }
  | { what: 'TAKE_LEAVE_BACK'; requestId: string }
  | { what: 'DECIDE'; punch: Punch; yes: boolean }
  | { what: 'REQUEST'; request: AskedCorrection; yes: boolean }
  | { what: 'UNDO'; correction: Correction; text: string }
  | { what: 'EXTRA'; ask: ExtraAsk };

/** "Keep it" is about the correction that was made last, or about the result when the times came after it. */
export function toKeep(corrected: Corrected | null): Correction | null {
  if (!corrected) return null;
  const { times, result, lookAgain } = corrected;
  if (lookAgain === 'TIMES_AFTER_RESULT') return result;
  if (!times || !result) return times ?? result;
  return times.at > result.at ? times : result;
}

/** Each leave of the day once. The two halves can belong to different ones, and only then the part matters. */
export function leavesOf({ leave }: Pick<Day, 'leave'>): { requestId: string; part: LeavePart }[] {
  const { first, second } = leave ?? {};
  if (first && second && first.requestId !== second.requestId) return [{ requestId: first.requestId, part: 'FIRST' }, { requestId: second.requestId, part: 'SECOND' }];
  const one = first ?? second;
  return one ? [{ requestId: one.requestId, part: 'WHOLE' }] : [];
}

/** The half that somebody missed when they were there in the other one. */
export function missedPart({ first, second }: Pick<Day, 'first' | 'second'>): LeavePart {
  if ((first === 'ABSENT') === (second === 'ABSENT')) return 'WHOLE';
  return first === 'ABSENT' ? 'FIRST' : 'SECOND';
}

export const whyFixed = (date: string, today: string): string =>
  date < firstOpenDay(today)
    ? 'This day is too old to change. Days can be changed back to the first day of last month.'
    : 'You cannot change this day. Only the Owner changes something on their own record.';

/** How long somebody was late, left early or was away, without what is nothing. */
export function minutesRows(day: Day, hasExtra: boolean): [string, number][] {
  const rows: [string, number][] = [
    ['Permission used', day.permissionMinutes ?? 0], ['Permission without pay', day.unpaidMinutes ?? 0], ['Late', day.lateMinutes], ['Left early', day.earlyMinutes], ['Extra time', hasExtra ? 0 : day.extraMinutes],
  ];
  return rows.filter(([, minutes]) => minutes > 0);
}

/** The words of the windows that leave a day as it is. */
export const KEEP = {
  HOLIDAY: {
    title: 'Keep this day as a holiday?', label: 'Keep the day', done: 'The day stays a holiday',
    follows: 'Nobody worked, and it stays a paid holiday. When something arrives for this day or the roster changes, it comes back to HR.',
  },
  LEAVE: {
    title: 'Keep the leave?', label: 'Keep the leave', done: 'The leave stays',
    follows: 'They worked, and it still counts as leave. The time they worked stays on record. When something arrives for this day or the roster changes, it comes back to HR.',
  },
  CLOSED: {
    title: 'Keep the day as it was closed?', label: 'Keep the day', done: 'The day stays as it was closed',
    follows: 'What came since stays on record and changes nothing. When something else arrives for this day, it comes back to HR.',
  },
} as const;

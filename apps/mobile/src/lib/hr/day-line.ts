import type { Day } from '@/lib/hr/attendance-types';
import { minutesInto, timeOn } from '@/lib/hr/clock';
import { minutesOf } from '@/lib/hr/dates';
import { endOf, isGoingOn } from '@/lib/hr/day-text';

/** The shift as a line, with where the work began and where it ended, or where the day is now. `from` and `to` in percent of it. */
export type DayLine = { starts: string; ends: string; checkIn: string; end: string; endLabel: 'Out' | 'Now'; from: number; to: number };

/** Null without a shift, without a check-in, and for a day that is over without an end. */
export function dayLineOf(day: Day, now: Date = new Date()): DayLine | null {
  const { date, shift, checkIn } = day;
  const end = endOf(day);
  if (!shift || !checkIn || (!end && !isGoingOn(day))) return null;
  const starts = minutesOf(shift.starts);
  const ends = minutesOf(shift.ends);
  const length = (ends > starts ? ends : ends + 24 * 60) - starts;
  const until = end ?? now.toISOString();
  const at = (instant: string) => Math.round(Math.min(100, Math.max(0, ((minutesInto(date, instant) - starts) / length) * 100)));
  return { starts: shift.starts, ends: shift.ends, checkIn: timeOn(date, checkIn), end: timeOn(date, until), endLabel: end ? 'Out' : 'Now', from: at(checkIn), to: at(until) };
}

import type { Shift } from '@/hooks/use-hr-setup';
import type { RosterDay } from '@/hooks/use-roster';
import { addDays, eachDay, mondayOf } from '../data/dates';

export type RosterHint = 'NO_DAY_OFF' | 'OVER_48_HOURS';

/** The limits of Tamil Nadu. They warn and never stop a save. */
export const HINT_TEXT: Record<RosterHint, string> = {
  NO_DAY_OFF: 'No day off in the week. Tamil Nadu asks for one.',
  OVER_48_HOURS: 'More than 48 hours of work in a week, the limit in Tamil Nadu.',
};

/** What one week breaks. `minutes` is the work of the whole week, without the rests. */
export function weekHints({ daysOff, minutes }: { daysOff: number; minutes: number }): RosterHint[] {
  const hints: RosterHint[] = [];
  if (daysOff === 0) hints.push('NO_DAY_OFF');
  if (minutes > 48 * 60) hints.push('OVER_48_HOURS');
  return hints;
}

/** The work of a shift that starts on this day, by the times that hold then. */
export const workMinutesOn = (shift: Shift, day: string) =>
  shift.versions.find((version) => !version.validFrom || version.validFrom <= day)?.workMinutes ?? 0;

export function usualShiftHints(shift: Shift | undefined, weeklyOffs: number[], day: string): RosterHint[] {
  return weekHints({ daysOff: weeklyOffs.length, minutes: shift ? workMinutesOn(shift, day) * (7 - weeklyOffs.length) : 0 });
}

/**
 * The hints for a shift given on some days, over the weeks these days lie in. `around` is what the roster has on other
 * days of those weeks, for one person. A day that is not in it counts as free: better no hint than a wrong one.
 */
export function someDaysHints({ shift, from, to, around, shifts }: { shift: Shift; from: string; to: string; around: RosterDay[]; shifts: Shift[] }): RosterHint[] {
  const minutesOn = (day: string) => {
    const known = around.find((one) => one.date === day);
    // The server leaves these days out.
    if (known?.kind === 'NOT_WORKING') return 0;
    if (from <= day && day <= to) return workMinutesOn(shift, day);
    const now = shifts.find((one) => one.id === known?.shift?.id);
    return now ? workMinutesOn(now, day) : 0;
  };
  const hints = new Set<RosterHint>();
  for (let monday = mondayOf(from); monday <= to; monday = addDays(monday, 7)) {
    const week = eachDay(monday, addDays(monday, 6)).map(minutesOn);
    for (const hint of weekHints({ daysOff: week.filter((minutes) => minutes === 0).length, minutes: week.reduce((sum, minutes) => sum + minutes, 0) })) hints.add(hint);
  }
  return [...hints];
}

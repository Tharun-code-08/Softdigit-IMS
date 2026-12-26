import type { HrExtraPart } from '@prisma/client';
import { startOfDayIn } from '../../common/utils/business-date';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { isUnder18 } from './check-in-rule';
import { daysIn, EXTRA_FROM, latest, NORMAL_DAY, weekOf, workedInWeek, type Confirmation, type ExtraView, type Period, type SeenDay } from './extra-days';
import { addDays } from './person-days';

/** Work above 8 hours on a day, and above 48 hours from Sunday to Saturday. Exact minutes. No database here. */
const NORMAL_WEEK = 48 * 60;
/** Above these HR gets a warning. */
const MOST_ON_A_DAY = 10.5 * 60;
const MOST_IN_A_WEEK = 57 * 60;

export const EXTRA_PARTS = ['DAY', 'WEEK'] as const satisfies HrExtraPart[];
export const EXTRA_WARNINGS = ['DAY_TOO_LONG', 'WEEK_TOO_LONG', 'UNDER_18'] as const;
export type ExtraWarning = (typeof EXTRA_WARNINGS)[number];

export type ExtraTime = {
  date: string;
  /** WEEK stands on the Saturday. */
  part: HrExtraPart;
  found: number;
  /** The newest line, only while its minutes found are those of now. */
  confirmed: { minutes: number; reason: string | null; by: string | null; at: string } | null;
  waits: boolean;
  weekMinutes: number;
  warnings: ExtraWarning[];
};

/** What HR confirmed, as long as the minutes found are those of now. Null also where there is no extra time any more. */
export function confirmedNow(view: ExtraView, date: string, part: HrExtraPart): Confirmation | null {
  const line = newestOf(view.facts.confirmations, date, part);
  return line && line.found > 0 && line.found === foundOn(view, date, part) ? line : null;
}

/** `since`: when it was there to be confirmed. */
export function timesOf(view: ExtraView, period: Period): { extra: ExtraTime; since: Date }[] {
  return daysIn(view, period).flatMap((seen) => EXTRA_PARTS.flatMap((part) => {
    const { date } = seen.day;
    const found = foundOn(view, date, part);
    if (!found) return [];
    const confirmed = newestOf(view.facts.confirmations, date, part);
    const counts = confirmed?.found === found ? confirmed : null;
    const weekMinutes = workedInWeek(view, date);
    const extra: ExtraTime = {
      date, part, found, weekMinutes, waits: !counts && seen.isOpen,
      confirmed: counts && { minutes: counts.minutes, reason: counts.reason, by: counts.by, at: counts.at.toISOString() },
      warnings: [
        ...(part === 'DAY' && seen.worked > MOST_ON_A_DAY ? (['DAY_TOO_LONG'] as const) : []),
        ...(weekMinutes > MOST_IN_A_WEEK ? (['WEEK_TOO_LONG'] as const) : []),
        ...(isUnder18(view.facts.dateOfBirth, parseDay(date)) ? (['UNDER_18'] as const) : []),
      ],
    };
    return [{ extra, since: part === 'DAY' ? seen.heard : weekSince(view, date) }];
  }));
}

/** The minutes of extra time; null while something about the day or the week is still open. */
export function foundOn(view: ExtraView, date: string, part: HrExtraPart): number | null {
  const seen = view.days.get(date);
  if (!seen || date < EXTRA_FROM) return 0;
  if (part === 'WEEK') return foundInWeek(view, date);
  if (!seen.isSettled) return null;
  return seen.isExempt ? 0 : seen.extraMinutes;
}

/**
 * What a day has above 8 hours is counted there already, so each day gives at most 8 hours to its week. Those of a holiday
 * with double pay are paid by themselves.
 */
function foundInWeek(view: ExtraView, date: string): number | null {
  const week = daysIn(view, weekOf(date));
  if (weekOf(date).to !== date || week.length < 7 || date >= view.clock.today) return 0;
  if (week.some((seen) => !seen.isSettled || waitsForChoice(view, seen))) return null;
  return Math.max(0, week.reduce((sum, seen) => sum + ofTheWeek(view, seen), 0) - NORMAL_WEEK);
}

const waitsForChoice = ({ choices }: ExtraView, { day, isHolidayWork, isOpen }: SeenDay): boolean => isHolidayWork && isOpen && !choices.has(day.date);

function ofTheWeek({ choices }: ExtraView, { day, holiday, timed, isExempt }: SeenDay): number {
  // Before the first day of these rules nobody is asked for a choice, so the hours are normal ones.
  const isPaidByItself = holiday !== null && day.date >= EXTRA_FROM && choices.get(day.date)?.choice !== 'OTHER_DAY';
  return isExempt || isPaidByItself ? 0 : Math.min(NORMAL_DAY, timed);
}

/** Once the last of its days and choices was settled, and not before the week was over. */
function weekSince(view: ExtraView, saturday: string): Date {
  const week = daysIn(view, weekOf(saturday));
  const sunday = startOfDayIn(formatDay(addDays(parseDay(saturday), 1)), view.clock.timeZone);
  return latest([sunday, ...week.flatMap(({ day, heard }) => [heard, view.choices.get(day.date)?.at])]);
}

/** The last one that was entered for a day or a week. */
export function newestOf(confirmations: readonly Confirmation[], date: string, part: HrExtraPart): Confirmation | null {
  const lines = confirmations.filter((line) => line.date === date && line.part === part);
  return lines.reduce<Confirmation | null>((newest, line) => (!newest || line.at > newest.at || (line.at.getTime() === newest.at.getTime() && line.id > newest.id) ? line : newest), null);
}

import { isRealDay } from '@/lib/hr/clock';
import { addDays, formatDate, formatDayShort, mondayOf } from '@/lib/hr/dates';
import type { RosterDay, RosterRow, RosterShift, UsualShift } from '@/lib/hr/roster-types';

/** The words of the roster, and about what holds from a day on until the next line. The website's features/hr/roster/roster-text. */

/** By the number the server has for them, from 0 to 6. */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'] as const;
/** In the order of a week on the roster. */
export const FROM_MONDAY: readonly number[] = [1, 2, 3, 4, 5, 6, 0];

/** The server searches for no longer text. */
const MOST_SEARCHED = 100;

/** The Monday of the week in the address. Anything that is no day gives this week. */
export const weekIn = (address: string | undefined, today: string): string => mondayOf(address && isRealDay(address) ? address : today);

/**
 * What is searched for to find one person in the roster, which has no other way to ask for them: whoever has the same name comes
 * too, so the row is then taken by its id. Of a name with more than one space in a row, which the server never finds, only the
 * words before them.
 */
export const nameToSearch = (name: string): string => name.trim().split(/\s{2,}|[^\S ]/)[0].slice(0, MOST_SEARCHED);

/** "General, Sunday off" */
export function usualText({ shift, weeklyOffs }: Pick<UsualShift, 'shift' | 'weeklyOffs'>): string {
  const offs = FROM_MONDAY.filter((day) => weeklyOffs.includes(day)).map((day) => WEEKDAYS[day]);
  return `${shift.name}, ${offs.length ? `${offs.join(', ')} off` : 'no weekly day off'}`;
}

/** What a new usual shift from `day` does to the one of today and the coming ones. */
export const otherUsualText = ({ usual, coming }: Pick<RosterRow, 'usual' | 'coming'>, day: string): string => otherLinesText(usual, coming, day, usualText);

/** What a new line from `day` does to the line of today and the coming ones: each holds until the next. '' for `day` while it is not known. `earlier`: those before `now`. */
export function otherLinesText<Line extends { from: string }>(now: Line | null, coming: readonly Line[], day: string, textOf: (line: Line) => string, earlier: readonly Line[] = []): string {
  const replaced = earlier.find((line) => line.from === day);
  const after = [...earlier, ...(now ? [now] : [])].filter((line) => day && day < line.from);
  return [
    replaced && `This replaces the line of ${formatDate(day)}: ${textOf(replaced)}.`,
    ...after.map((line) => `From ${formatDate(line.from)} ${textOf(line)} stays.`),
    after.length > 0 && (after.length === 1 ? 'To replace it, choose that day.' : 'To replace one, choose its day.'),
    comingText(coming, day, textOf),
  ].filter(Boolean).join(' ');
}

function comingText<Line extends { from: string }>(coming: readonly Line[], day: string, textOf: (line: Line) => string): string {
  if (coming.length === 0) return '';
  const sameDay = coming.find((line) => line.from === day);
  if (sameDay) return `This replaces the change already set for ${formatDate(day)}: ${textOf(sameDay)}.`;
  return `Already set: ${coming.map((line) => `from ${formatDate(line.from)} ${textOf(line)}`).join('; ')}. That stays.`;
}

const timesText = ({ starts, ends }: RosterShift) => `${starts} to ${ends}${ends < starts ? ', next day' : ''}`;

/** What a day is, in a word or two. */
export function dayLabel({ kind, shift, holiday, changed }: RosterDay): string {
  if (kind === 'SHIFT') return shift?.name ?? 'Shift';
  if (kind === 'HOLIDAY') return holiday ?? 'Holiday';
  if (kind === 'OFF') return changed ? 'Day off' : 'Week off';
  return kind === 'NO_SHIFT' ? 'No shift' : 'Does not work here';
}
/** What there is to say beside that: "21:00 to 06:00, next day, work on Pongal, set for this day only". */
export const dayDetails = (day: RosterDay): string => [
  day.shift && timesText(day.shift),
  day.shift && day.holiday && `work on ${day.holiday}`,
  day.changed && 'set for this day only',
].filter(Boolean).join(', ');
/** Both in one line. */
export const dayText = (day: RosterDay): string => [dayLabel(day), dayDetails(day)].filter(Boolean).join(', ');

/**
 * A week in one line, with days that are the same beside each other put together: "Mon to Wed: General, Thu: Night, Fri to Sun:
 * Week off". Without the days on which somebody does not work here.
 */
export function weekText(days: readonly RosterDay[]): string {
  const runs: { from: string; to: string; label: string }[] = [];
  for (const day of days) {
    if (day.kind === 'NOT_WORKING') continue;
    const label = dayLabel(day);
    const last = runs.at(-1);
    if (last?.label === label && addDays(last.to, 1) === day.date) last.to = day.date;
    else runs.push({ from: day.date, to: day.date, label });
  }
  const name = (day: string) => formatDayShort(day).slice(0, 3);
  return runs.map(({ from, to, label }) => `${from === to ? name(from) : `${name(from)} to ${name(to)}`}: ${label}`).join(', ');
}

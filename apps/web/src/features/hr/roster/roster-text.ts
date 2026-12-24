import type { RosterDay, RosterRow, RosterShift, UsualShift } from '@/hooks/use-roster';
import { formatDate, mondayOf } from '../data/dates';

/** By the number the server has for them, from 0 to 6. */
export const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
/** In the order of a week on the roster. */
export const FROM_MONDAY = [1, 2, 3, 4, 5, 6, 0];

/** The Monday of the week in the address. Anything that is no day gives this week. */
export function weekIn(address: string, today: string) {
  const isDay = /^20\d\d-\d\d-\d\d$/.test(address) && !Number.isNaN(Date.parse(`${address}T00:00:00Z`));
  return mondayOf(isDay ? address : today);
}

/** "General, Sunday off" */
export function usualText({ shift, weeklyOffs }: UsualShift) {
  const offs = FROM_MONDAY.filter((day) => weeklyOffs.includes(day)).map((day) => WEEKDAYS[day]);
  return `${shift.name}, ${offs.length ? `${offs.join(', ')} off` : 'no weekly day off'}`;
}

/** What a new usual shift from `day` does to the one of today and the coming ones. */
export const otherUsualText = ({ usual, coming }: RosterRow, day: string) => otherLinesText(usual, coming, day, usualText);

/** What a new line from `day` does to the line of today and the coming ones: each holds until the next. '' for `day` while it is not known. `earlier`: those before `now`. */
export function otherLinesText<Line extends { from: string }>(now: Line | null, coming: Line[], day: string, textOf: (line: Line) => string, earlier: Line[] = []) {
  const replaced = earlier.find((line) => line.from === day);
  const after = [...earlier, ...(now ? [now] : [])].filter((line) => day && day < line.from);
  return [
    replaced && `This replaces the line of ${formatDate(day)}: ${textOf(replaced)}.`,
    ...after.map((line) => `From ${formatDate(line.from)} ${textOf(line)} stays.`),
    after.length > 0 && (after.length === 1 ? 'To replace it, choose that day.' : 'To replace one, choose its day.'),
    comingText(coming, day, textOf),
  ].filter(Boolean).join(' ');
}

function comingText<Line extends { from: string }>(coming: Line[], day: string, textOf: (line: Line) => string) {
  if (coming.length === 0) return '';
  const sameDay = coming.find((line) => line.from === day);
  if (sameDay) return `This replaces the change already set for ${formatDate(day)}: ${textOf(sameDay)}.`;
  return `Already set: ${coming.map((line) => `from ${formatDate(line.from)} ${textOf(line)}`).join('; ')}. That stays.`;
}

const timesText = ({ starts, ends }: RosterShift) => `${starts} to ${ends}${ends < starts ? ', next day' : ''}`;

/** What stands in the cell. */
export function dayLabel({ kind, shift, holiday, changed }: RosterDay) {
  if (kind === 'SHIFT') return shift?.name ?? 'Shift';
  if (kind === 'HOLIDAY') return holiday ?? 'Holiday';
  if (kind === 'OFF') return changed ? 'Day off' : 'Week off';
  return kind === 'NO_SHIFT' ? 'No shift' : 'Does not work here';
}

/** The cell in full: "Night, 21:00 to 06:00, next day, work on Pongal, set for this day only". */
export const dayText = (day: RosterDay) => [
  dayLabel(day),
  day.shift && timesText(day.shift),
  day.shift && day.holiday && `work on ${day.holiday}`,
  day.changed && 'set for this day only',
].filter(Boolean).join(', ');

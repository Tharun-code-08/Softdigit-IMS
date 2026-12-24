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

/** What a new usual shift from `day` does to the one of today and the coming ones. '' for `day` while it is not known. */
export function otherUsualText({ usual, coming }: RosterRow, day: string) {
  if (usual && day && day < usual.from) return [`From ${formatDate(usual.from)} ${usualText(usual)} stays. To replace it, choose that day.`, comingText(coming, day)].filter(Boolean).join(' ');
  return comingText(coming, day);
}

function comingText(coming: UsualShift[], day: string) {
  if (coming.length === 0) return '';
  const sameDay = coming.find((usual) => usual.from === day);
  if (sameDay) return `This replaces the change already set for ${formatDate(day)}: ${usualText(sameDay)}.`;
  return `Already set: ${coming.map((usual) => `from ${formatDate(usual.from)} ${usualText(usual)}`).join('; ')}. That stays.`;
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

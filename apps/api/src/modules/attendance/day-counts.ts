import type { Asked, Day, HalfResult } from './day-result';
import { isCounted } from './punch';
import { lastCheckOut, shiftSpan, workSpan } from './punch-days';

/** What HR counts about the days of a person. No database here. */

/** The day waits for HR, or somebody was refused at the door and HR has not decided about it: they would only show as "Not in". */
export const isWaiting = ({ state, waitingForHr, punches }: Pick<Day, 'state' | 'waitingForHr' | 'punches'>): boolean =>
  waitingForHr || (state !== 'NO_ATTENDANCE' && punches.some((punch) => punch.state === 'REFUSED'));

/** One day of the month page: without its check-ins. */
export type MonthDay = Pick<Day, 'date' | 'state' | 'first' | 'second' | 'kind' | 'holiday' | 'leave' | 'checkIn' | 'checkOut' | 'closedAt' | 'lateMinutes' | 'workedMinutes'> & { waiting: boolean; corrected: boolean };

export function monthDay(day: Day): MonthDay {
  const { date, state, first, second, kind, holiday, leave, checkIn, checkOut, closedAt, lateMinutes, workedMinutes } = day;
  return { date, state, first, second, kind, holiday, leave, checkIn, checkOut, closedAt, lateMinutes, workedMinutes, waiting: isWaiting(day), corrected: day.corrected !== null };
}

/** Days absent and on leave count half a day for each half. */
export type DayNumbers = { waiting: number; late: number; absent: number; leave: number; unpaidLeave: number };

/** The numbers beside a person. */
export function countDays(days: MonthDay[]): DayNumbers {
  const halves = (result: HalfResult) => days.flatMap(({ first, second }) => [first, second]).filter((half) => half === result).length / 2;
  return {
    waiting: days.filter(({ waiting }) => waiting).length, late: days.filter(({ lateMinutes }) => lateMinutes > 0).length,
    absent: halves('ABSENT'), leave: halves('LEAVE'), unpaidLeave: halves('UNPAID_LEAVE'),
  };
}

/**
 * A forgotten check-out: the last check-in that counts has no check-out from the phone, and the last time for it is over.
 * Only the check-ins are looked at, so a typed or confirmed time changes nothing. Somebody whose check-out was refused or
 * rejected did not forget it. Nobody has to check out where HR marks the day or no check-in is needed, or on a whole day of leave.
 */
export function forgotCheckOut({ date, state, shift, way, leave, punches }: Pick<Day, 'date' | 'state' | 'shift' | 'way' | 'leave' | 'punches'>, { now, timeZone }: Pick<Asked, 'now' | 'timeZone'>): boolean {
  const span = shiftSpan({ date, shift }, timeZone);
  const last = punches.map((punch) => punch.kind === 'IN' && isCounted(punch)).lastIndexOf(true);
  const work = workSpan(span, leave);
  if (!work || way !== 'PHONE' || state === 'NO_ATTENDANCE' || last < 0) return false;
  return !punches.slice(last + 1).some(({ kind }) => kind === 'OUT') && now.getTime() > lastCheckOut(span, Date.parse(punches[last].time), work)!;
}

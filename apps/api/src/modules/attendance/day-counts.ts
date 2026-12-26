import type { Asked, Day, HalfResult } from './day-result';
import { isCounted } from './punch';
import { lastCheckOut, permissionSpans, shiftSpan, workSpan } from './punch-days';

/** What HR counts about the days of a person. No database here. */

/** The day waits for HR, or somebody was refused at the door and HR has not decided about it: they would only show as "Not in". */
export const isWaiting = ({ state, waitingForHr, punches }: Pick<Day, 'state' | 'waitingForHr' | 'punches'>): boolean =>
  waitingForHr || (state !== 'NO_ATTENDANCE' && punches.some((punch) => punch.state === 'REFUSED'));

/** One day of the month page: without its check-ins. */
export type MonthDay = Pick<Day, 'date' | 'state' | 'first' | 'second' | 'kind' | 'holiday' | 'checkIn' | 'checkOut' | 'closedAt' | 'lateMinutes' | 'workedMinutes' | 'leave' | 'permissionMinutes' | 'unpaidMinutes'> & { waiting: boolean; corrected: boolean };

export function monthDay(day: Day): MonthDay {
  const { date, state, first, second, kind, holiday, checkIn, checkOut, closedAt, lateMinutes, workedMinutes, leave, permissions, permissionMinutes, unpaidMinutes } = day;
  return { date, state, first, second, kind, holiday, checkIn, checkOut, closedAt, lateMinutes, workedMinutes, leave, ...(permissions && { permissionMinutes, unpaidMinutes }), waiting: isWaiting(day), corrected: day.corrected !== null };
}

/** The numbers beside a person: days that wait, days they came late, and days absent and on leave, half a day for each half. */
export function countDays(days: MonthDay[]): { waiting: number; late: number; absent: number; leave: number; unpaidLeave: number } {
  const halves = (result: HalfResult) => days.flatMap(({ first, second }) => [first, second]).filter((half) => half === result).length;
  return {
    waiting: days.filter(({ waiting }) => waiting).length, late: days.filter(({ lateMinutes }) => lateMinutes > 0).length,
    absent: halves('ABSENT') / 2, leave: halves('LEAVE') / 2, unpaidLeave: halves('UNPAID_LEAVE') / 2,
  };
}

/**
 * A forgotten check-out: the last check-in that counts has no check-out from the phone, and the last time for it is over. Or
 * somebody came back after the work without one.
 * Only the check-ins are looked at, so a typed or confirmed time changes nothing. Somebody whose check-out was refused or
 * rejected did not forget it. Nobody has to check out where HR marks the day or no check-in is needed, or on a whole day of leave.
 */
export function forgotCheckOut({ date, state, shift, leave, permissions, way, punches }: Pick<Day, 'date' | 'state' | 'shift' | 'leave' | 'permissions' | 'way' | 'punches'>, { now, timeZone }: Pick<Asked, 'now' | 'timeZone'>): boolean {
  const span = shiftSpan({ date, shift }, timeZone);
  const isIn = (punch: Day['punches'][number]) => punch.kind === 'IN' && isCounted(punch);
  const last = punches.map(isIn).lastIndexOf(true);
  const work = workSpan(span, leave, permissionSpans({ date, shift, permissions }, timeZone));
  if (!work || way !== 'PHONE' || state === 'NO_ATTENDANCE' || last < 0) return false;
  const cameBack = punches.some((punch, index) => {
    if (!isIn(punch) || Date.parse(punch.time) < work.to) return false;
    // Refused and rejected check-outs are looked at here too.
    const before = punches.slice(0, index).filter((one) => one.kind === 'OUT' || isIn(one)).at(-1);
    return before?.kind === 'IN' && Date.parse(before.time) < work.to;
  });
  return cameBack || (!punches.slice(last + 1).some(({ kind }) => kind === 'OUT') && now.getTime() > lastCheckOut(span, Date.parse(punches[last].time), work)!);
}

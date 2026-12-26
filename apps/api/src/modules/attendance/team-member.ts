import type { HrLeavePart } from '@prisma/client';
import { refused } from '../hr-setup/refusals';
import type { Employment } from '../hr-setup/roster-day';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { Day, DayState } from './day-result';
import { monthOf } from './person-days';
import { leavePart, toldHalf, type ToldResult } from './team-today';
import { placeOf } from './today';

/** What a manager sees of the month of one of their people in the HR app. No database here. Never what HR has to look into, nor whether leave is paid. */

export type MemberDay = Pick<Day, 'date' | 'kind' | 'holiday' | 'checkIn' | 'checkOut' | 'workFrom' | 'workTo'> & {
  state: DayState; first: ToldResult | null; second: ToldResult | null; late: boolean; leave: HrLeavePart | null; closedAutomatically: boolean; closed: boolean;
};

export function memberDay(day: Day): MemberDay {
  const { date, state, first, second, kind, holiday, checkIn, checkOut, workFrom, workTo, lateMinutes, closedAt, locked } = day;
  const isOpen = first === null && second === null;
  return {
    date, state, first: toldHalf(day, 'first'), second: toldHalf(day, 'second'), kind, holiday, checkIn, checkOut, workFrom, workTo,
    // As the list of today says it.
    late: placeOf(day) === 'IN' && lateMinutes > 0,
    leave: isOpen ? leavePart(day.leave) : null,
    // HR can have chosen a check-out that came later.
    closedAutomatically: closedAt !== null && checkOut === null, closed: locked !== undefined,
  };
}

/** From the first to the last working day. */
export function memberDays(days: readonly Day[], { joiningDate, exitDate }: Pick<Employment, 'joiningDate' | 'exitDate'>): MemberDay[] {
  const [first, last] = [joiningDate && formatDay(joiningDate), exitDate && formatDay(exitDate)];
  return days.filter(({ date }) => (!first || date >= first) && (!last || date <= last)).map(memberDay);
}

/** The first and the last day of the month. `month`: "2026-12"; this one without it. */
export function monthAsked(month: string | undefined, today: Date): [Date, Date] {
  const [first, last] = monthOf(month ? parseDay(`${month}-01`) : today);
  if (first > today) throw refused('month', 'Choose this month or one before.');
  return [first, last];
}

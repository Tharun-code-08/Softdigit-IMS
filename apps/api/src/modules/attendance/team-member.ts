import type { HrLeavePart } from '@prisma/client';
import { refused } from '../hr-setup/refusals';
import type { Employment } from '../hr-setup/roster-day';
import { formatDay, parseDay } from '../payroll/pay-lines';
import type { Day, DayState, HalfResult } from './day-result';
import { monthOf } from './person-days';
import { leavePart } from './team-today';
import { placeOf } from './today';

/** What a manager sees of the month of one of their people in the HR app. No database here. Never what HR has to look into, nor whether leave is paid. */

export type ToldResult = Exclude<HalfResult, 'UNPAID_LEAVE'>;
export type MemberDay = Pick<Day, 'date' | 'kind' | 'holiday' | 'checkIn' | 'checkOut' | 'workFrom' | 'workTo'> & {
  state: DayState; first: ToldResult | null; second: ToldResult | null; late: boolean; leave: HrLeavePart | null; closedAutomatically: boolean; closed: boolean;
};

const told = (half: HalfResult | null): ToldResult | null => (half === 'UNPAID_LEAVE' ? 'LEAVE' : half);

export function memberDay(day: Day): MemberDay {
  const { date, state, first, second, kind, holiday, checkIn, checkOut, workFrom, workTo, lateMinutes, closedAt, locked } = day;
  const isOpen = first === null && second === null;
  // Leave shortens the times of the shift, and a result that HR set by hand does not: beside it they would say that it is unpaid.
  const hasLeaveResult = told(first) === 'LEAVE' || told(second) === 'LEAVE';
  return {
    date, state, first: told(first), second: told(second), kind, holiday, checkIn, checkOut,
    workFrom: hasLeaveResult ? null : workFrom, workTo: hasLeaveResult ? null : workTo,
    // As the list of today says it.
    late: placeOf(day) === 'IN' && lateMinutes > 0,
    // Only without a result: beside one, a result that HR set by hand would look different from leave, and so say that it is unpaid.
    leave: isOpen ? leavePart(day.leave) : null,
    closedAutomatically: closedAt !== null, closed: locked !== undefined,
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

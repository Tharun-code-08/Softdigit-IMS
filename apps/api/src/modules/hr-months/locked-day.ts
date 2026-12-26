import type { HrLeaveKind } from '@prisma/client';
import type { Day, HalfResult } from '../attendance/day-result';
import type { ExtraView } from '../attendance/extra-days';
import { confirmedNow } from '../attendance/extra-time';
import type { LockedDay } from '../attendance/locked-days';
import type { PayDay } from '../attendance/pay-day';
import { isOfYearEnd, sumOf, type Entry } from '../hr-leave/balance';

/** What is kept of a month when it is closed. No database here. */

/** The sums of one person. Half a day is 0.5, and everything else is minutes. */
export type MonthSums = {
  days: Record<HalfResult, number>;
  /** Days before attendance began in their shop. */
  withoutAttendance: number;
  worked: number; normal: number; extra: number; permission: number; overLimit: number; missed: number;
  /** Paid holidays worked for double pay. */
  holidaysWorked: number;
  /** Towards the credit of earned leave: a half that is present is half a day, and work on a day off or a holiday a whole one. */
  daysWorked: number;
};
/** What somebody had of a type on the last day of the month. */
export type LeaveLeft = { typeId: string; name: string; shortName: string; kind: HrLeaveKind; credited: number; taken: number; left: number };

export function lockedDayOf(view: ExtraView, date: string): LockedDay {
  const { day: { punches: _punches, locked: _locked, ...day }, worked } = view.days.get(date)!;
  const of = (part: 'DAY' | 'WEEK') => {
    const line = confirmedNow(view, date, part);
    return line && { found: line.found, minutes: line.minutes };
  };
  const choice = view.choices.get(date);
  return {
    ...day, extra: { day: of('DAY'), week: of('WEEK') },
    holidayWork: choice ? { minutes: worked, choice: choice.choice, otherDay: choice.otherDay } : null,
    standsFor: [...view.choices.values()].find(({ otherDay }) => otherDay === date)?.date ?? null,
  };
}

const RESULTS: HalfResult[] = ['PRESENT', 'ABSENT', 'LEAVE', 'UNPAID_LEAVE', 'OFF', 'HOLIDAY'];
export function sumsOf(days: readonly { day: Pick<Day, 'first' | 'second' | 'state' | 'workedMinutes'>; pay: PayDay }[]): MonthSums {
  const halves = days.flatMap(({ day: { first, second } }) => [first, second]);
  const add = (of: (pay: PayDay) => number) => days.reduce((sum, { pay }) => sum + of(pay), 0);
  // Also the day of a holiday that somebody worked for another day off.
  const isFreeDay = ({ day: { first, second } }: (typeof days)[number]) => [first, second].every((half) => half === 'OFF' || half === 'HOLIDAY');
  return {
    days: Object.fromEntries(RESULTS.map((result) => [result, halves.filter((half) => half === result).length / 2])) as MonthSums['days'],
    withoutAttendance: days.filter(({ day }) => day.state === 'NO_ATTENDANCE').length,
    worked: days.reduce((sum, { day }) => sum + day.workedMinutes, 0), normal: add((pay) => pay.normalMinutes), extra: add((pay) => pay.extraMinutes), permission: add((pay) => pay.permissionMinutes),
    overLimit: add((pay) => pay.overLimitMinutes), missed: add((pay) => pay.missedMinutes), holidaysWorked: add((pay) => pay.holidayHalves) / 2,
    daysWorked: days.reduce((sum, one) => sum + (isFreeDay(one) ? (one.day.workedMinutes > 0 ? 1 : 0) : [one.day.first, one.day.second].filter((half) => half === 'PRESENT').length / 2), 0),
  };
}

/** `entries`: everything of one type until the last day of the month, on which `left` is the balance. */
export function leaveLeftOf(entries: readonly Entry[], firstDay: Date, left: number): Pick<LeaveLeft, 'credited' | 'taken' | 'left'> {
  const ofMonth = entries.filter(({ day }) => day >= firstDay);
  const isTaken = ({ kind }: Entry) => kind === 'TAKEN' || kind === 'RETURNED';
  const [taken, others] = [ofMonth.filter(isTaken), ofMonth.filter((entry) => !isTaken(entry) && !isOfYearEnd(entry))].map((some) => sumOf(some.map(({ days }) => days)));
  // Not -0.
  return { credited: others, taken: taken ? -taken : 0, left };
}

import type { PersonDto } from './attendance.dto';
import { isWaiting, monthDay, type MonthDay } from './day-counts';
import type { Day, HalfResult } from './day-result';

/** The lines of the reports, from the days of the people. No database here. */

export const REPORTS = ['attendance', 'late', 'absent'] as const;
export type Report = (typeof REPORTS)[number];

/** Days with a result count each half as 0.5, so that these and `open` add up to the days with attendance. */
export type PersonTotals = {
  present: number; absent: number; leave: number; unpaidLeave: number; off: number; holiday: number;
  /** Days that have come and have no result yet. */
  open: number;
  late: number; lateMinutes: number; workedMinutes: number;
  /** Days with the mark "Closed automatically". */
  closed: number;
  waiting: number;
};
export type PersonLine = PersonDto & PersonTotals;
export type ReportDay = MonthDay & Pick<Day, 'shift'>;
export type DayLine = PersonDto & { day: ReportDay };

/** Attendance has started for the person, and the day has come. */
const isPast = ({ state }: Pick<Day, 'state'>) => state !== 'NO_ATTENDANCE' && state !== 'COMING';

/** Null for somebody without a day of attendance: a line of zeros would look like nobody came. */
export function totalsOf(all: readonly Day[]): PersonTotals | null {
  const days = all.filter(isPast);
  if (!days.length) return null;
  const halves = (result: HalfResult) => days.flatMap(({ first, second }) => [first, second]).filter((half) => half === result).length / 2;
  const sum = (minutes: 'lateMinutes' | 'workedMinutes') => days.reduce((all, day) => all + day[minutes], 0);
  return {
    present: halves('PRESENT'), absent: halves('ABSENT'), leave: halves('LEAVE'), unpaidLeave: halves('UNPAID_LEAVE'), off: halves('OFF'), holiday: halves('HOLIDAY'),
    open: days.filter(({ first }) => first === null).length,
    late: days.filter(({ lateMinutes }) => lateMinutes > 0).length, lateMinutes: sum('lateMinutes'), workedMinutes: sum('workedMinutes'),
    closed: days.filter(({ closedAt }) => closedAt !== null).length, waiting: days.filter(isWaiting).length,
  };
}

/** The same days that the month page counts as late or absent. */
const BELONGS: Record<Exclude<Report, 'attendance'>, (day: Day) => boolean> = {
  late: ({ lateMinutes }) => lateMinutes > 0,
  absent: ({ first, second }) => first === 'ABSENT' || second === 'ABSENT',
};
export const daysOf = (report: Exclude<Report, 'attendance'>, days: readonly Day[]): ReportDay[] =>
  days.filter(BELONGS[report]).map((day) => ({ ...monthDay(day), shift: day.shift }));

/** What was typed is in the name or in the employee number. */
export function isSearched({ name, employeeCode }: Pick<PersonDto, 'name' | 'employeeCode'>, search = ''): boolean {
  const wanted = search.trim().toLowerCase();
  return name.toLowerCase().includes(wanted) || employeeCode.toLowerCase().includes(wanted);
}

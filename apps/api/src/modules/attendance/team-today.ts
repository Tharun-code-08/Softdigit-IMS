import type { HrLeavePart } from '@prisma/client';
import { formatDay } from '../payroll/pay-lines';
import type { Day, HalfResult } from './day-result';
import { isCounted, type PunchMark } from './punch';
import { placeOf, type DayPlace } from './today';

/** What a manager sees of a day of their people in the HR app. No database here. Never a photo, a distance, pay, or the type of leave. */

/** The rest is between HR and the person. */
export const TEAM_MARKS = ['OUTSIDE', 'NO_LOCATION', 'POOR_LOCATION', 'TIME_NOT_SURE', 'SENT_LATER'] as const satisfies readonly PunchMark[];
export type TeamMark = (typeof TEAM_MARKS)[number];

/** Of the check-ins and check-outs that count. */
export function teamMarks(punches: Day['punches']): TeamMark[] {
  const has = new Set<PunchMark>(punches.filter(isCounted).flatMap(({ marks }) => marks));
  return TEAM_MARKS.filter((mark) => has.has(mark));
}

type Half = 'first' | 'second';
const HALVES: readonly Half[] = ['first', 'second'];

/** NOT_AT_WORK: HR said it, and the manager hears no more of it than that. */
export type ToldResult = Exclude<HalfResult, 'UNPAID_LEAVE'> | 'NOT_AT_WORK';

/**
 * What a manager hears of a half. Leave only where approved leave stands, paid or not. Where none does, unpaid leave can only be set by
 * HR, and would be told by any word of its own: so everything that HR sets as not worked is told by the same one.
 */
export function toldHalf(day: Pick<Day, Half | 'leave' | 'corrected'>, half: Half): ToldResult | null {
  const result = day[half];
  if (result === 'UNPAID_LEAVE') return day.leave?.[half] ? 'LEAVE' : 'NOT_AT_WORK';
  return result === 'ABSENT' && day.corrected?.result?.[half] === 'ABSENT' ? 'NOT_AT_WORK' : result;
}

/** A result that HR set on a day of leave and that says nothing but leave is left out, so that the day stands where leave stands. */
export function asManagerSees(day: Day): Day {
  const set = day.corrected?.result;
  if (!set) return day;
  const saysOnlyLeave = HALVES.every((half) => toldHalf(day, half) === 'LEAVE' || set[half] === null);
  return saysOnlyLeave ? { ...day, corrected: { ...day.corrected!, result: null } } : day;
}

/** How much of the day is leave; whether it is paid is not said. */
export function leavePart(leave: Day['leave']): HrLeavePart | null {
  if (!leave?.first && !leave?.second) return null;
  return leave.first && leave.second ? 'WHOLE' : leave.first ? 'FIRST' : 'SECOND';
}

export type TeamWho = { employeeId: string; name: string; designation: string | null };
export type TeamLine = TeamWho & Pick<Day, 'checkIn' | 'checkOut' | 'closedAt' | 'workFrom'> & { place: DayPlace | null; late: boolean; leave: HrLeavePart | null; marks: TeamMark[] };

/** The line of a person in the list of today, and on their own page. */
export function teamLine({ employeeId, name, designation }: TeamWho, day: Day): TeamLine {
  const place = placeOf(day);
  return {
    employeeId, name, designation, place, late: place === 'IN' && day.lateMinutes > 0,
    checkIn: day.checkIn, checkOut: day.checkOut, closedAt: day.closedAt, workFrom: day.workFrom, leave: leavePart(day.leave), marks: teamMarks(day.punches),
  };
}

export const TEAM_RANGES = ['WEEK', 'MONTH', 'THREE_MONTHS'] as const;
export type TeamRange = (typeof TEAM_RANGES)[number];
/** `count` is null when nobody had to check in. */
export type OnTimeBar = { from: string; count: number | null };

const addDays = (day: Date, days: number) => new Date(day.getTime() + days * 24 * 3600_000);
const WEEKS = 5;
const MONTHS = 3;
const mondayOf = (day: Date) => addDays(day, -((day.getUTCDay() + 6) % 7));
const monthStart = (day: Date, back: number) => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() - back, 1));

/** The first day of each bar, the oldest first: the last 7 days, 5 weeks from Monday, or 3 months. The last one holds today. */
export function barStarts(range: TeamRange, today: Date): Date[] {
  const back = (count: number, start: (ago: number) => Date) => Array.from({ length: count }, (_, index) => start(count - 1 - index));
  switch (range) {
    case 'WEEK':
      return back(7, (ago) => addDays(today, -ago));
    case 'MONTH':
      return back(WEEKS, (ago) => addDays(mondayOf(today), -7 * ago));
    case 'THREE_MONTHS':
      return back(MONTHS, (ago) => monthStart(today, ago));
  }
}

type OnTimeDay = Pick<Day, 'date' | 'way' | 'workFrom' | 'lateMinutes'> & Parameters<typeof placeOf>[0];
/** Only where the person checks in by phone: nobody else can be on time. Not before the shift. */
const mustCheckIn = (day: OnTimeDay) => day.way === 'PHONE' && day.workFrom !== null && day.state !== 'NO_ATTENDANCE' && placeOf(day) !== 'STARTS_LATER';
/** As the list says it, so not on a day that HR has set to absent. */
const isOnTime = (day: OnTimeDay) => day.checkIn !== null && day.lateMinutes === 0 && placeOf(day) === 'IN';

/** How many came on time on each day on which anybody had to check in. `counted` goes on from the people before. */
export function countOnTime(days: readonly OnTimeDay[], counted: ReadonlyMap<string, number> = new Map()): Map<string, number> {
  const byDate = new Map(counted);
  for (const day of days) if (mustCheckIn(day)) byDate.set(day.date, (byDate.get(day.date) ?? 0) + Number(isOnTime(day)));
  return byDate;
}

/** How many people came on time: on each day, or for a week or a month the average of its working days. `byDate`: countOnTime of everybody. */
export function onTimeBars(range: TeamRange, today: Date, byDate: ReadonlyMap<string, number>): OnTimeBar[] {
  const starts = barStarts(range, today).map(formatDay);
  return starts.map((from, index) => {
    const until = starts[index + 1] ?? formatDay(addDays(today, 1));
    const dates = [...byDate.keys()].filter((date) => date >= from && date < until);
    // Today is not over, and would pull the average down.
    const over = dates.filter((date) => date !== formatDay(today));
    const counted = (over.length ? over : dates).map((date) => byDate.get(date)!);
    return { from, count: counted.length ? Math.round(counted.reduce((sum, one) => sum + one, 0) / counted.length) : null };
  });
}

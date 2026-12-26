import { versionOn } from '../hr-setup/shift-times';
import { parseDay } from '../payroll/pay-lines';
import { fromLastYear, type Days } from './balance';
import type { LeaveHalf } from './leave-halves';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import { leaveYearOf, leaveYears } from './leave-year';

/** Which halves of leave are paid from the balance. No database here. Days are counted in whole hundredths. */
const HALF = 50;

/** A leave year with every day on which its balance changes, the first one is its first day. */
type Year = {
  to: number;
  days: number[];
  /** The balance from that day on. */
  left: number[];
  /** The most that goes into the next one. */
  limit: number;
};

/**
 * One half after the other, in the order given: paid when no balance on its day or later falls below zero because of it.
 * `entries`: all lines of the type and the credits that are due until the end of the leave year of the last line or half.
 */
export function payable(entries: readonly Days[], type: TypeFacts, start: LeaveStart, halves: readonly LeaveHalf[]): boolean[] {
  if (!hasBalance(type.kind)) return halves.map(() => type.kind === 'MATERNITY');
  if (!halves.length) return [];
  const years = yearsOf(entries, type, start, halves.map(({ date }) => parseDay(date)));
  return halves.map(({ date }) => takeHalf(years, parseDay(date).getTime()));
}

function yearsOf(entries: readonly Days[], type: TypeFacts, start: LeaveStart, halves: Date[]): Year[] {
  const inTime = (a: Date, b: Date) => a.getTime() - b.getTime();
  const [first] = [...halves].sort(inTime);
  const last = [...halves, ...entries.map(({ day }) => day)].sort(inTime).at(-1)!;
  let over = Math.round((fromLastYear(entries, type, start, leaveYearOf(first, start.yearStart)) ?? 0) * 100);
  return leaveYears(first, last, start.yearStart).map(({ from, to }) => {
    const own = entries.filter(({ day }) => day >= from && day <= to);
    const days = [...new Set([from, ...own.map(({ day }) => day), ...halves.filter((day) => day >= from && day <= to)].map((day) => day.getTime()))].sort((a, b) => a - b);
    const added = new Map<number, number>();
    for (const { day, days: number } of own) added.set(day.getTime(), (added.get(day.getTime()) ?? 0) + Math.round(number * 100));
    let left = over;
    const lefts = days.map((day) => (left += added.get(day) ?? 0));
    const carryOver = versionOn(type.versions, to)?.carryOver ?? null;
    const limit = carryOver === null ? Infinity : Math.round(carryOver * 100);
    over = Math.min(left, limit);
    return { to: to.getTime(), days, left: lefts, limit };
  });
}

/** Takes half a day off every balance that it touches, or nothing. */
function takeHalf(years: Year[], day: number): boolean {
  const touched: { year: Year; from: number; less: number }[] = [];
  let less = HALF;
  for (const year of years.filter(({ to }) => to >= day)) {
    if (!less) break;
    const from = touched.length ? 0 : year.days.indexOf(day);
    if (year.left.slice(from).some((left) => left < less)) return false;
    touched.push({ year, from, less });
    const last = year.left.at(-1)!;
    // Above the limit the next year gets the same with half a day less.
    less = Math.min(last, year.limit) - Math.min(last - less, year.limit);
  }
  for (const { year, from, less: off } of touched) for (let at = from; at < year.left.length; at += 1) year.left[at] -= off;
  return true;
}

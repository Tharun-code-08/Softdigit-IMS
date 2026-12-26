import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { lowestFrom } from './balance';
import type { LeavePerson } from './credits';
import type { LeaveHalf, NotCounted } from './leave-halves';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import { entriesUntil } from './leave-settle';
import { leaveYearOf, type LeaveYear } from './leave-year';

/** What a request for leave takes, as people see it before it is saved. No database here. */
export type Left = { now: number; after: number };
export type LeaveCount = {
  days: number;
  unpaidDays: number;
  /** In the leave year of the first day: the smallest balance from that day on, or from today. Null for a type whose days are not counted. */
  balance: Left | null;
  /** The same for the next leave year, when some of the leave lies in it. */
  nextYear: Left | null;
  notCounted: NotCounted[];
};

/** `person`: without this leave. `added`: its halves, each paid or not. */
export function leaveCount(person: LeavePerson, type: TypeFacts, start: LeaveStart, { from, added, notCounted }: { from: Date; added: readonly (LeaveHalf & { paid: boolean })[]; notCounted: NotCounted[] }, today: Date): LeaveCount {
  const paid = added.filter((half) => half.paid);
  const count = { days: added.length / 2, unpaidDays: (added.length - paid.length) / 2, notCounted };
  if (!hasBalance(type.kind)) return { ...count, balance: null, nextYear: null };

  const year = leaveYearOf(from, start.yearStart);
  const next = leaveYearOf(dayAfter(year.to), start.yearStart);
  const entries = entriesUntil(person, type, start, [...added, { date: formatDay(year.to), half: 'SECOND' }]);
  const taken = [...entries, ...paid.map(({ date }) => ({ day: parseDay(date), days: -0.5 }))];
  const leftIn = ({ to }: LeaveYear, since: Date): Left => {
    const first = since > to ? to : since;
    const [now, after] = [entries, taken].map((some) => Math.max(0, lowestFrom(some, type, start, first, to)));
    return { now, after };
  };
  return {
    ...count,
    balance: leftIn(year, from > today ? from : today),
    nextYear: added.some(({ date }) => parseDay(date) >= next.from) ? leftIn(next, next.from) : null,
  };
}

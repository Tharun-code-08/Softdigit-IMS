import { dayAfter, parseDay } from '../payroll/pay-lines';
import { entriesOf, lowestFrom } from './balance';
import type { LeavePerson } from './credits';
import type { NotCounted } from './leave-halves';
import { hasBalance, type LeaveStart, type TypeFacts } from './leave-rules';
import type { NewLine, StoredHalf } from './leave-settle';
import { leaveYearOf, type LeaveYear } from './leave-year';

/** What a leave takes, in days, before somebody records it. No database here. */
export type NowAndAfter = { now: number; after: number };
export type LeaveCount = {
  days: number;
  unpaidDays: number;
  /** The smallest balance from the first day until the end of its leave year. Null: days of this kind are not counted. */
  balance: NowAndAfter | null;
  /** The same for the leave year after it, when the leave goes into it. */
  nextYear: NowAndAfter | null;
  notCounted: NotCounted[];
};

type Asked = {
  from: Date;
  /** All that count of this leave. */
  halves: readonly StoredHalf[];
  /** Everything that settle writes for the person. */
  lines: readonly Pick<NewLine, 'typeId' | 'date' | 'days'>[];
  notCounted: NotCounted[];
};

export function leaveCount(person: LeavePerson, type: TypeFacts, start: LeaveStart, { from, halves, lines, notCounted }: Asked, today: Date): LeaveCount {
  const count = { days: halves.length / 2, unpaidDays: halves.filter(({ paid }) => !paid).length / 2, notCounted };
  if (!hasBalance(type.kind)) return { ...count, balance: null, nextYear: null };

  const first = [from, today, start.from].reduce((last, day) => (day > last ? day : last));
  const year = leaveYearOf(first, start.yearStart);
  const next = leaveYearOf(dayAfter(year.to), start.yearStart);
  const before = entriesOf(person, type, start, next.to);
  const after = [...before, ...lines.filter(({ typeId }) => typeId === type.id).map(({ date, days }) => ({ day: parseDay(date), days }))];
  const [now, then] = [before, after].map((entries) => (day: Date, until: Date) => Math.max(0, lowestFrom(entries, type, start, day, until)));
  const both = (day: Date, { to }: LeaveYear): NowAndAfter => ({ now: now(day, to), after: then(day, to) });
  const goesOn = halves.some(({ date }) => parseDay(date) >= next.from && parseDay(date) <= next.to);
  return { ...count, balance: both(first, year), nextYear: goesOn ? both(next.from, next) : null };
}

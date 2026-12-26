import { formatDay, parseDay } from '../payroll/pay-lines';
import { at, checkIn, checkOut, GENERAL, INDIA, workDay } from './attendance.testing';
import { basisOf, type Correction } from './corrections';
import type { Clock } from './day-changes';
import { attendanceDays, type AttendanceFacts, type Day } from './day-result';
import { viewOf, type Choice, type Confirmation, type ExtraFacts } from './extra-days';
import { timesOf } from './extra-time';
import { holidayWorkOf } from './holiday-work';
import { addDays } from './person-days';
import type { PunchFacts } from './punch';
import type { RosterDay } from '../hr-setup/roster-day';
import type { WorkDay } from './punch-days';

/** Short ways to write the days for the tests of extra time. 10 January 2027 is a Sunday, the 16th a Saturday. */
export const full = (day: string) => (day.length === 2 ? `2027-01-${day}` : day);
/** "14 09:00" is in January 2027. */
export const on = (text: string) => at(`${full(text.split(' ')[0])} ${text.split(' ')[1]}`);

export const clockAt = (now: string, firstDay = '2026-12-01'): Clock => {
  const instant = on(now);
  return { now: instant, timeZone: INDIA, firstDay, today: full(now.split(' ')[0]) };
};
export const LATER = clockAt('25 12:00', '2026-12-01');

/** Checked in at 9:00 and out so many hours of work later. The shift has a rest of one hour. */
export function worked(day: string, hours: number, more: Partial<PunchFacts> = {}): PunchFacts[] {
  const [from, isFree] = [on(`${day} 09:00`), FREE.has(day)];
  return [checkIn(from, more), checkOut(new Date(from.getTime() + (hours + (isFree || hours <= 4 ? 0 : 1)) * 3600_000), more)];
}
/** The Sundays of these weeks, on which nobody has a shift. */
const FREE = new Set(['2026-12-27', '03', '10', '17', '24', '31']);

type Line = Correction extends infer One ? (One extends Correction ? Omit<One, 'basis'> : never) : never;
export type Given = {
  punches?: PunchFacts[];
  /** Another kind of day than the usual one. */
  days?: Record<string, WorkDay>;
  corrections?: Record<string, Line[]>;
  facts?: Partial<Omit<ExtraFacts, 'asked' | 'answered' | 'planned'>>;
  /** Days with a request that waits. */
  asked?: string[];
  /** Days with a request that got a no, and when. */
  answered?: Record<string, string>;
  /** What a day would be without a roster day of its own, where that is not the usual shift. */
  planned?: Record<string, Pick<RosterDay, 'kind' | 'holiday'>>;
  clock?: Clock;
};

/** The usual shift from 9 to 6 each day, and Sundays free. */
export const usual = (day: string, more: Partial<WorkDay> = {}): WorkDay => workDay(full(day), new Date(full(day)).getUTCDay() === 0 ? 'OFF' : GENERAL, more);
/** A paid holiday for everybody, without a shift. The hours of it have no rest. */
export const holiday = (day: string, more: Partial<WorkDay> = {}): WorkDay => workDay(full(day), 'HOLIDAY', more);

export function factsOf({ punches = [], days = {}, corrections = {} }: Given): AttendanceFacts {
  const all = Array.from({ length: 50 }, (_, n) => formatDay(addDays(parseDay('2026-12-18'), n)));
  const own = new Map(Object.entries(days).map(([day, one]) => [full(day), one]));
  const facts = all.map((date) => own.get(date) ?? usual(date));
  const lines = new Map(Object.entries(corrections).map(([day, theirs]) => [full(day), theirs.map((line) => ({ basis: basisOf(facts.find(({ date }) => date === full(day))!), ...line }) as Correction)]));
  return { days: facts, punches, confirmed: new Map(), corrections: lines, kept: new Map() };
}
export const daysOf = (given: Given, facts = factsOf(given), forHr = true): Day[] =>
  attendanceDays(facts, { from: '2026-12-20', to: '2027-02-04', now: (given.clock ?? LATER).now, timeZone: INDIA, forHr });

export const view = (given: Given) =>
  viewOf(daysOf(given), {
    confirmations: [], choices: [], jobLines: [], dateOfBirth: null, ...given.facts, asked: new Set((given.asked ?? []).map(full)),
    answered: new Map(Object.entries(given.answered ?? {}).map(([day, when]) => [full(day), on(when)])), planned: plannedBy(given),
  }, given.clock ?? LATER);

function plannedBy({ planned = {} }: Given): ExtraFacts['planned'] {
  const own = new Map(Object.entries(planned).map(([day, one]) => [full(day), one]));
  return (date) => own.get(date) ?? usual(date);
}

export const PERIOD = { from: '2026-12-27', to: '2027-01-31' };
export const times = (given: Given) => timesOf(view(given), PERIOD);
export const works = (given: Given) => holidayWorkOf(view(given), PERIOD);
/** "16 WEEK 240 waits" */
export const short = (given: Given) => times(given).map(({ extra: { date, part, found, waits } }) => `${date.startsWith('2027-01') ? date.slice(8) : date} ${part} ${found}${waits ? ' waits' : ''}`);

let made = 0;
export const confirmation = (day: string, part: Confirmation['part'], found: number, minutes: number, when = '20 10:00'): Confirmation =>
  ({ id: `c${(made += 1)}`, date: full(day), part, found, minutes, reason: minutes < found ? 'Only this was asked for' : null, by: 'HR person', at: on(when) });
/** `hadShift`: the roster had a shift of its own for the other day. */
export const choice = (day: string, otherDay: string | null = null, when = '20 10:00', hadShift = false): Choice =>
  ({ hadShift, id: `h${(made += 1)}`, date: full(day), choice: otherDay ? 'OTHER_DAY' : 'DOUBLE_PAY', otherDay: otherDay && full(otherDay), madeBy: 'PERSON', by: 'HR person', at: on(when) });

import type { HrChoiceMadeBy, HrExtraPart, HrHolidayChoice, HrLegalGroup } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { firstOpenDay } from '../hr-setup/refusals';
import { versionOn, type FromDay } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { isOpen, type Clock } from './day-changes';
import { isWaiting } from './day-counts';
import type { Day } from './day-result';
import { addDays } from './person-days';

/** What the days of one person say about extra time and work on a holiday, before anything is worked out. No database here. */

/** Extra time and a choice after a holiday are asked for from this day on. A week is asked for by its Saturday. */
export const EXTRA_FROM = '2027-01-01';
/** Work up to this on one day is normal work. */
export const NORMAL_DAY = 8 * 60;

/** What HR confirmed of the minutes found, one line for each time. */
export type Confirmation = { id: string; date: string; part: HrExtraPart; found: number; minutes: number; reason: string | null; by: string | null; at: Date };
/** What somebody gets for work on a holiday. */
export type Choice = { id: string; date: string; choice: HrHolidayChoice; otherDay: string | null; madeBy: HrChoiceMadeBy; by: string | null; at: Date };
export type LoadedFacts = {
  confirmations: Confirmation[];
  /** Only those that were not taken back. */
  choices: Choice[];
  jobLines: (FromDay & { legalGroup: HrLegalGroup | null })[];
};
export type ExtraFacts = LoadedFacts & {
  dateOfBirth: Date | null;
  /** The days with a request for a correction that nobody has decided yet. */
  asked: ReadonlySet<string>;
};

export type SeenDay = {
  day: Day;
  /** The minutes that a check-in by phone or a typed time shows. Where neither is asked for, nobody counts extra time. */
  timed: number;
  /** Nothing about it is open any more. Nobody can settle a day that is too old, so it counts as it is. */
  isSettled: boolean;
  /** It can still be changed. */
  isOpen: boolean;
  /** The rules on extra time are not for this person on this day. */
  isExempt: boolean;
  /** They worked on a paid holiday and can choose something for it. Check-ins show that also where nobody has to check in. */
  isHolidayWork: boolean;
};
export type ExtraView = {
  days: ReadonlyMap<string, SeenDay>;
  /** By the day of the work. */
  choices: ReadonlyMap<string, Choice>;
  facts: ExtraFacts;
  clock: Clock;
};
/** Both days included. */
export type Period = { from: string; to: string };

const EXEMPT = new Set<HrLegalGroup | null | undefined>(['MANAGER', 'TRAVELLING']);
const SETTLED = new Set<Day['state']>(['DONE', 'FREE', 'NO_ATTENDANCE']);

/** `days`: those of extraPeriod. */
export function viewOf(days: Day[], facts: ExtraFacts, clock: Clock): ExtraView {
  const seen = (day: Day): SeenDay => {
    const timed = !day.shift || day.way === 'PHONE' || day.corrected?.times ? day.workedMinutes : 0;
    const isExempt = isExemptOn(facts, day.date);
    const isSettled = day.date < clock.firstDay || (SETTLED.has(day.state) && !isWaiting(day) && !facts.asked.has(day.date));
    return { day, timed, isExempt, isSettled, isOpen: isOpen(day, clock), isHolidayWork: isSettled && !isExempt && day.holiday !== null && day.workedMinutes > 0 && day.date >= EXTRA_FROM };
  };
  return { days: new Map(days.map((day) => [day.date, seen(day)])), choices: new Map(facts.choices.map((one) => [one.date, one])), facts, clock };
}

export function clockFor(now: Date, timeZone: string): Clock {
  const today = businessDate(now, timeZone);
  return { now, timeZone, today: formatDay(today), firstDay: formatDay(firstOpenDay(today)) };
}

/** An empty group is a worker. */
export const isExemptOn = ({ jobLines }: Pick<ExtraFacts, 'jobLines'>, date: string): boolean => EXEMPT.has(versionOn(jobLines, parseDay(date))?.legalGroup);

/** The days to load for these: their weeks are whole then, and so are the days that can be free for a holiday. */
export const extraPeriod = (from: Date, to: Date): [Date, Date] => [addDays(from, -6), addDays(to, 6)];

export function daysIn({ days }: ExtraView, { from, to }: Period): SeenDay[] {
  return [...days.values()].filter(({ day }) => day.date >= from && day.date <= to);
}

/** From Sunday to Saturday. */
export function weekOf(date: string): Period {
  const day = parseDay(date);
  const sunday = addDays(day, -day.getUTCDay());
  return { from: formatDay(sunday), to: formatDay(addDays(sunday, 6)) };
}

/** Everything worked in the week of a day, up to today. */
export const workedInWeek = (view: ExtraView, date: string): number =>
  daysIn(view, weekOf(date)).reduce((sum, { day }) => (day.date <= view.clock.today ? sum + day.workedMinutes : sum), 0);

/** The last moment at which something was heard of a day, or HR said something about it. */
export function lastHeard({ checkOut, checkOutUntil, closedAt, punches, corrected, kept }: Day): Date {
  const said = [corrected?.times?.at, corrected?.result?.at, kept?.at, ...punches.flatMap(({ receivedAt, decision }) => [receivedAt, decision?.at])];
  return latest([checkOut, closedAt && checkOutUntil, ...said]);
}

export const latest = (times: (Date | string | null | undefined)[]): Date => new Date(Math.max(0, ...times.flatMap((time) => (time ? [new Date(time).getTime()] : []))));

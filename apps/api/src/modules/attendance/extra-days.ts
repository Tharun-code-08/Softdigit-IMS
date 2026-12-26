import type { HrChoiceMadeBy, HrExtraPart, HrHolidayChoice, HrLegalGroup } from '@prisma/client';
import { businessDate } from '../../common/utils/business-date';
import { loadOpenDays } from '../hr-setup/month-lock';
import { firstOpenDay } from '../hr-setup/refusals';
import type { RosterDay } from '../hr-setup/roster-day';
import { shiftHours, toMinutes, versionOn, type FromDay } from '../hr-setup/shift-times';
import { formatDay, parseDay } from '../payroll/pay-lines';
import { isOpen, type Clock } from './day-changes';
import { isWaiting } from './day-counts';
import { minutesOf, spansIn, type Day } from './day-result';
import { addDays } from './person-days';
import { middleOf, shiftSpan } from './punch-days';

/** What the days of one person say about extra time and work on a holiday, before anything is worked out. No database here. */

/** Extra time and a choice after a holiday are asked for from this day on. A week is asked for by its Saturday. */
export const EXTRA_FROM = '2027-01-01';
/** Work up to this on one day is normal work. */
export const NORMAL_DAY = 8 * 60;

/** What HR confirmed of the minutes found, one line for each time. */
export type Confirmation = { id: string; date: string; part: HrExtraPart; found: number; minutes: number; reason: string | null; by: string | null; at: Date };
/** What somebody gets for work on a holiday. `hadShift`: the roster itself had a shift for the other day, which was not the usual one. */
export type Choice = { id: string; date: string; choice: HrHolidayChoice; otherDay: string | null; hadShift: boolean; madeBy: HrChoiceMadeBy; by: string | null; at: Date };
export type LoadedFacts = {
  confirmations: Confirmation[];
  /** Only those that were not taken back. */
  choices: Choice[];
  jobLines: (FromDay & { legalGroup: HrLegalGroup | null })[];
  /** The days with a request for a correction that nobody has decided yet. */
  asked: ReadonlySet<string>;
  /** When the last request of a day got a no, or was taken back. A yes is a correction. */
  answered: ReadonlyMap<string, Date>;
};
export type ExtraFacts = LoadedFacts & {
  dateOfBirth: Date | null;
  /** What a day would be if the roster had nothing of its own for it. */
  planned: (date: string) => Pick<RosterDay, 'kind' | 'holiday'>;
};

export type SeenDay = {
  day: Day;
  /** The paid holiday of this person, also where the roster has a day off on it. */
  holiday: string | null;
  /** The minutes of work, less where HR set a result by hand that takes a half or the whole day. */
  worked: number;
  /** Those of `worked` that a check-in by phone or a typed time shows. Where neither is asked for, nobody counts extra time. */
  timed: number;
  /** Above 8 hours. */
  extraMinutes: number;
  /** The last moment at which something was heard of the day, or HR said something about it. */
  heard: Date;
  /** Nothing about it is open any more. Nobody can settle a day that is too old, so it counts as it is. */
  isSettled: boolean;
  /** It can still be changed. */
  isOpen: boolean;
  /** The rules on extra time are not for this person on this day. */
  isExempt: boolean;
  /** They worked on a paid holiday and can choose something for it. Check-ins show that also where nobody has to check in. */
  countsAsHoliday: boolean;
  /** The same once the day is settled. */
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
    const { worked, extraMinutes } = countedMinutes(day, clock.timeZone);
    const holiday = day.holiday ?? (day.kind === 'OFF' ? facts.planned(day.date).holiday : null);
    const isExempt = isExemptOn(facts, day.date);
    // A closed day is as it was, whatever is asked for or comes since.
    const isSettled = !!day.locked || day.date < clock.firstDay || (SETTLED.has(day.state) && !isWaiting(day) && !facts.asked.has(day.date));
    const countsAsHoliday = !isExempt && holiday !== null && worked > 0 && day.date >= EXTRA_FROM;
    return {
      day, holiday, worked, extraMinutes, isExempt, isSettled, countsAsHoliday,
      timed: !day.shift || day.way === 'PHONE' || day.corrected?.times ? worked : 0,
      heard: latest([lastHeard(day), facts.answered.get(day.date)]), isOpen: !day.locked && isOpen(day, clock), isHolidayWork: isSettled && countsAsHoliday,
    };
  };
  return { days: new Map(days.map((day) => [day.date, seen(day)])), choices: new Map(facts.choices.map((one) => [one.date, one])), facts, clock };
}

/**
 * Check-ins stay as they came when HR sets a result by hand, but a half that is absent or unpaid holds no work. One half that
 * is left gives at most half of the shift, and no extra time of the day. About a half on leave the result says nothing: what
 * was worked in it stays, and only that when HR took the other half.
 */
function countedMinutes(day: Day, timeZone: string): { worked: number; extraMinutes: number } {
  const { shift, corrected, workedMinutes, extraMinutes } = day;
  const halves = corrected?.result ? [corrected.result.first, corrected.result.second] : [];
  const left = halves.filter((half) => half === 'PRESENT' || half === null);
  if (left.length === halves.length) return { worked: workedMinutes, extraMinutes };
  const most = left.length === 0 ? 0 : left[0] === null ? workedInHalf(day, halves[0] === null ? 'first' : 'second', timeZone) : halfOf(shift);
  return { worked: Math.min(workedMinutes, most), extraMinutes: 0 };
}

/** By the clock. Without a shift nobody knows which half it was, and then it is none on leave. */
function workedInHalf(day: Day, half: 'first' | 'second', timeZone: string): number {
  const shift = shiftSpan(day, timeZone);
  if (!shift) return 0;
  const middle = middleOf(shift);
  return minutesOf(spansIn(day), shift.rest, half === 'first' ? { from: shift.from, to: middle } : { from: middle, to: shift.to });
}

/** Half of the work of a shift, and at least half a normal day. */
function halfOf(shift: Day['shift']): number {
  if (!shift) return NORMAL_DAY / 2;
  const minutes = (time: string | null) => (time === null ? null : toMinutes(time));
  const { workMinutes } = shiftHours({ starts: toMinutes(shift.starts), ends: toMinutes(shift.ends), restFrom: minutes(shift.restFrom), restTo: minutes(shift.restTo) });
  return Math.max(NORMAL_DAY, workMinutes) / 2;
}

/** `open`: the first day that can still change, where the company closes its months. */
export function clockFor(now: Date, timeZone: string, open?: Date): Clock {
  const today = businessDate(now, timeZone);
  return { now, timeZone, today: formatDay(today), firstDay: formatDay(open ?? firstOpenDay(today)) };
}

export async function openClock(db: Parameters<typeof loadOpenDays>[0], companyId: string, now: Date, timeZone: string): Promise<Clock> {
  return clockFor(now, timeZone, (await loadOpenDays(db, companyId, businessDate(now, timeZone))).open);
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
  daysIn(view, weekOf(date)).reduce((sum, { day, worked }) => (day.date <= view.clock.today ? sum + worked : sum), 0);

function lastHeard({ checkOut, checkOutUntil, closedAt, punches, corrected, kept }: Day): Date {
  const said = [corrected?.times?.at, corrected?.result?.at, kept?.at, ...punches.flatMap(({ receivedAt, decision }) => [receivedAt, decision?.at])];
  return latest([checkOut, closedAt && checkOutUntil, ...said]);
}

export const latest = (times: (Date | string | null | undefined)[]): Date => new Date(Math.max(0, ...times.flatMap((time) => (time ? [new Date(time).getTime()] : []))));

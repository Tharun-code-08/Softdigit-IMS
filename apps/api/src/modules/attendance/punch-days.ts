import { businessDate, instantIn } from '../../common/utils/business-date';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import { ruleOn, type RuleLine, type RuleValues } from '../hr-settings/company-rules';
import { rosterDays, shopOn, type RosterDay, type RosterHoliday, type RosterPerson, type RosterShift } from '../hr-setup/roster-day';
import { toMinutes, toTime, versionOn, type FromDay, type ShiftTimes } from '../hr-setup/shift-times';
import { checkInRuleOn, type CheckInRule, type CheckInWay } from './check-in-rule';
import { neverCut, standing, type Correction } from './corrections';
import { counts, wholeMinute, type PunchFacts, type ShopName } from './punch';

/** What a person's days are for attendance, and which day each check-in belongs to. No database here. */
const MINUTE = 60_000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
/** Before a shift starts and after it ends. */
export const WINDOW = 4 * HOUR;
/** For a check-out where no shift says when the work ends. */
const WITHOUT_SHIFT = 12 * HOUR;

/** The leave of half a day. `paid`: from the balance. `asked`: the times of a permission that became this half day. */
export type DayLeave = { requestId: string; type: { id: string; name: string; shortName: string }; paid: boolean; asked?: ClockTimes };
/** By the clocks of the company. A time before the start of the shift is on the next day. */
export type ClockTimes = { from: string; to: string };
/** Approved permission. `paidMinutes`: how many of its minutes are paid at most. */
export type DayPermission = ClockTimes & { requestId: string; paidMinutes: number };
/** `since`: when it was approved, or HR changed it last. */
export type AgreedPermission = DayPermission & { since: Date };
export type LeaveHalves = { first: DayLeave | null; second: DayLeave | null };
export type WorkShift = RosterShift & { restFrom: string | null; restTo: string | null; graceMinutes: number };
/** A day of the roster with what else decides about its result. */
export type WorkDay = Pick<RosterDay, 'date' | 'kind' | 'holiday'> & {
  shift: WorkShift | null;
  /** The home shop of the day. */
  shop: ShopName | null;
  /** Attendance has begun in that shop. */
  attendance: boolean;
  way: CheckInWay;
  /** What happens when nobody checks out. */
  forgotten: RuleValues['FORGOTTEN_CHECK_OUT'];
  /** Null without leave, and on a day that costs no leave. */
  leave: LeaveHalves | null;
  /** Left out without any, and on a day that costs none. */
  permissions?: DayPermission[];
  /** Only with permission: when the last of it was approved or changed. */
  permissionSince?: Date;
};

export type AttendanceShop = ShopName & { attendanceFrom: Date | null };
export type WorkDayFacts = {
  person: RosterPerson;
  holidays: RosterHoliday[];
  /** Every shift the person has, with whole versions. */
  shifts: { id: string; versions: (FromDay & ShiftTimes & { graceMinutes: number })[] }[];
  /** Every shop of the company: without a home shop the earliest first day of all counts. */
  shops: AttendanceShop[];
  rules: (FromDay & CheckInRule)[];
  dateOfBirth: Date | null;
  /** The settings of HR for the company. */
  settings: RuleLine[];
  /** By the day: the halves that count as leave. */
  leave: ReadonlyMap<string, LeaveHalves>;
  /** By the day. */
  permissions?: ReadonlyMap<string, AgreedPermission[]>;
};

export function workDays({ person, holidays, shifts, shops, rules, dateOfBirth, settings, leave, permissions }: WorkDayFacts, from: Date, to: Date): WorkDay[] {
  return rosterDays(person, holidays, from, to).map(({ date, kind, holiday, shift }) => {
    const day = parseDay(date);
    const shopId = shopOn(person, day);
    const shop = shops.find(({ id }) => id === shopId);
    const allowed = shift && holiday === null ? permissions?.get(date) : undefined;
    return {
      date, kind, holiday,
      shift: shift && withRest(shift, versionOn(shifts.find(({ id }) => id === shift.id)!.versions, day)!),
      shop: shop ? { id: shop.id, name: shop.name } : null,
      attendance: hasBegun(shopId === null ? shops : shop ? [shop] : [], day),
      way: checkInRuleOn(rules, dateOfBirth, day).way,
      forgotten: ruleOn(settings, 'FORGOTTEN_CHECK_OUT', day),
      leave: kind === 'NOT_WORKING' || neverCut({ kind, holiday }) ? null : (leave.get(date) ?? null),
      ...(allowed && { permissions: allowed.map(({ since: _, ...one }) => one), permissionSince: new Date(Math.max(...allowed.map(({ since }) => since.getTime()))) }),
    };
  });
}

const withRest = (shift: RosterShift, { restFrom, restTo, graceMinutes }: ShiftTimes & { graceMinutes: number }): WorkShift =>
  ({ ...shift, restFrom: restFrom === null ? null : toTime(restFrom), restTo: restTo === null ? null : toTime(restTo), graceMinutes });

const hasBegun = (shops: AttendanceShop[], day: Date): boolean => shops.some(({ attendanceFrom }) => attendanceFrom !== null && attendanceFrom <= day);

/** From an instant to an instant, in milliseconds. */
export type Span = { from: number; to: number };
export type ShiftSpan = Span & { rest: Span | null };

/** The days of a whole company have few shifts, and each day is asked for several times. */
const foundSpans = new Map<string, Readonly<ShiftSpan>>();
const MOST_SPANS = 20_000;

/** The shift of a day as instants. Its times are what the clocks show, so on the day of a clock change it is longer or shorter. */
export function shiftSpan({ date, shift }: { date: string; shift: Omit<WorkShift, 'graceMinutes'> | null }, timeZone: string): Readonly<ShiftSpan> | null {
  if (!shift) return null;
  const asked = `${timeZone} ${date} ${shift.starts} ${shift.ends} ${shift.restFrom} ${shift.restTo}`;
  const known = foundSpans.get(asked);
  if (known) return known;
  const span = findSpan(date, shift, timeZone);
  if (foundSpans.size >= MOST_SPANS) foundSpans.clear();
  foundSpans.set(asked, span);
  return span;
}

function findSpan(date: string, shift: Omit<WorkShift, 'graceMinutes'>, timeZone: string): ShiftSpan {
  const at = (time: string) => instantOn(date, shift, time, timeZone);
  return { from: at(shift.starts), to: at(shift.ends), rest: shift.restFrom && shift.restTo ? { from: at(shift.restFrom), to: at(shift.restTo) } : null };
}

function instantOn(date: string, { starts }: Pick<RosterShift, 'starts'>, time: string, timeZone: string): number {
  const isNextDay = toMinutes(time) < toMinutes(starts);
  return instantIn(isNextDay ? formatDay(dayAfter(parseDay(date))) : date, toMinutes(time), timeZone).getTime();
}

/**
 * Times that somebody asked for on the day of a shift, as instants. The shift can have changed since, and can start later than
 * they do now. So only the end says on which day they are, and the start is the last one before it.
 */
export function askedSpan(date: string, shift: Pick<RosterShift, 'starts'>, { from, to }: ClockTimes, timeZone: string): Span {
  const end = instantOn(date, shift, to, timeZone);
  const isEndNextDay = toMinutes(to) < toMinutes(shift.starts);
  const isStartNextDay = isEndNextDay && toMinutes(from) < toMinutes(to);
  return { from: instantIn(isStartNextDay ? formatDay(dayAfter(parseDay(date))) : date, toMinutes(from), timeZone).getTime(), to: end };
}

/** The permissions of a day as instants: what lies inside the shift, which can have changed since, by their time. */
export function permissionSpans({ date, shift, permissions = [] }: Pick<WorkDay, 'date' | 'permissions'> & { shift: Omit<WorkShift, 'graceMinutes'> | null }, timeZone: string): (DayPermission & { span: Span })[] {
  const whole = shiftSpan({ date, shift }, timeZone);
  if (!whole || !permissions.length) return [];
  return permissions
    .map((one) => {
      const { from, to } = askedSpan(date, shift!, one, timeZone);
      return { ...one, span: { from: Math.max(from, whole.from), to: Math.min(to, whole.to) } };
    })
    .filter(({ span }) => span.from < span.to)
    .sort((a, b) => a.span.from - b.span.from);
}

/**
 * Where the two halves meet: where the rest ends, or the middle of the working time. After a rest at the start or the end of the shift
 * one half would hold no work. A whole minute, as every time that people type: otherwise no permission could cover exactly one half.
 */
export function middleOf({ from, to, rest }: ShiftSpan): number {
  if (rest && rest.from > from && rest.to < to) return rest.to;
  const [starts, ends] = [rest?.from === from ? rest.to : from, rest?.to === to ? rest.from : to];
  return Math.floor((starts + ends) / 2 / MINUTE) * MINUTE;
}

export const isLeaveAllDay = (leave: LeaveHalves | null): boolean => !!leave?.first && !!leave.second;

/**
 * What is worked of a shift: all of it but the half on leave, and but permission at its start or its end. Null without a shift,
 * and when the whole day is leave. `away`: of permissionSpans.
 */
export function workSpan(shift: ShiftSpan | null, leave: LeaveHalves | null, away: readonly { span: Span }[] = []): Span | null {
  if (!shift || isLeaveAllDay(leave)) return null;
  const whole = { from: leave?.first ? middleOf(shift) : shift.from, to: leave?.second ? middleOf(shift) : shift.to };
  const from = away.reduce((starts, { span }) => (span.from <= starts ? Math.max(starts, span.to) : starts), whole.from);
  const to = away.reduceRight((ends, { span }) => (span.to >= ends ? Math.min(ends, span.from) : ends), whole.to);
  return from < to ? { from, to } : whole;
}

/**
 * The last time for the check-out: 4 hours after the shift. When the last check-in came at or after the end of the work, or on
 * a day without any, 12 hours after it if that is later. `work`: the shift without the half on leave.
 */
export function lastCheckOut(shift: Span | null, lastCheckIn: number | null, work: Span | null = shift): number | null {
  const afterShift = shift && shift.to + WINDOW;
  if (lastCheckIn === null) return work && afterShift;
  return work && lastCheckIn < work.to ? afterShift : Math.max(lastCheckIn + WITHOUT_SHIFT, afterShift ?? 0);
}

/** By the time of the tap. The rest only makes the order the same every time. */
const byTime = (a: PunchFacts, b: PunchFacts) =>
  a.time.getTime() - b.time.getTime() || a.receivedAt.getTime() - b.receivedAt.getTime() || a.kind.localeCompare(b.kind) || a.id.localeCompare(b.id);

/** `afterTime`: a check-out after the last time for it. */
export type PlacedPunch = PunchFacts & { afterTime: boolean };

/** The check-ins HR typed that count, in the order of their time. `open`: HR typed no check-out with it. */
const typedCheckIns = (corrections: ReadonlyMap<string, Correction[]>) =>
  [...corrections]
    .flatMap(([date, ofDay]) => {
      const { times } = standing(ofDay);
      return times?.checkIn ? [{ date, time: times.checkIn.getTime(), open: times.checkOut === null }] : [];
    })
    .sort((a, b) => a.time - b.time);

/** The last check-in that counts, from the phone or typed. `open`: it has no check-out yet. */
type CheckedIn = { date: string; time: number; until: number; open: boolean };

/**
 * The check-ins of each day, in the order of their time. `days` and `punches` go from two days before to two days after the
 * days that are asked for. One that does not count is put where it would be if it did, and changes nothing for the others.
 * A check-in that HR typed belongs to the day it was typed for, and takes the check-outs after it as one of the phone does.
 */
export function punchesByDay(days: WorkDay[], { punches, corrections }: { punches: PunchFacts[]; corrections: ReadonlyMap<string, Correction[]> }, timeZone: string): Map<string, PlacedPunch[]> {
  const shifts = days.flatMap(({ date, shift }) => {
    const span = shiftSpan({ date, shift }, timeZone);
    return span ? [{ date, span }] : [];
  });
  const spanOf = new Map(shifts.map(({ date, span }) => [date, span]));
  /** The shift that starts nearest to the time, among those whose window holds it. This runs for each check-in: no lists are made here. */
  const windowOrDay = (time: number): string => {
    let nearest: { date: string; from: number } | null = null;
    for (const { date, span: { from, to } } of shifts) {
      if (time < from - WINDOW || time > to + WINDOW) continue;
      const closer = nearest === null ? -1 : Math.abs(time - from) - Math.abs(time - nearest.from) || from - nearest.from;
      if (closer < 0) nearest = { date, from };
    }
    return nearest?.date ?? formatDay(businessDate(new Date(time), timeZone));
  };

  const placed = new Map<string, PlacedPunch[]>();
  const checkedIn = (date: string, time: number, open: boolean): CheckedIn => ({ date, time, until: lastCheckOut(spanOf.get(date) ?? null, time)!, open });
  const typed = typedCheckIns(corrections);
  let last: CheckedIn | null = null;
  for (const punch of [...punches].sort(byTime)) {
    const time = punch.time.getTime();
    // As in withTyped: what the phone sent in the same minute comes before the typed time.
    while (typed.length && typed[0].time < wholeMinute(punch.time)) {
      const next = typed.shift()!;
      last = checkedIn(next.date, next.time, next.open);
    }
    // A second check-out stays with the first one while it is in time: it says nothing about the next day.
    const before: CheckedIn | null = punch.kind === 'OUT' && last && (time <= last.until || (last.open && time - last.time <= DAY)) ? last : null;
    const date: string = before ? before.date : windowOrDay(time);
    const placedPunch = { ...punch, afterTime: before !== null && time > before.until };
    const ofDay = placed.get(date);
    if (ofDay) ofDay.push(placedPunch); else placed.set(date, [placedPunch]);
    if (!counts(punch)) continue;
    if (punch.kind === 'IN') last = checkedIn(date, time, true);
    else if (before) before.open = false;
  }
  return placed;
}

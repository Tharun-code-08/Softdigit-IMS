import { businessDate, startOfDayIn } from '../../common/utils/business-date';
import type { RosterDayKind } from '../hr-setup/roster-day';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import type { CheckInWay } from './check-in-rule';
import { handedHalf, keptOf, lookAgainAt, neverCut, standing, withTyped, type Correction, type Kept, type LookAgain, type ResultCorrection, type TimesCorrection } from './corrections';
import { counts, isCounted, showPunch, wholeMinute, type Punch, type PunchFacts, type ShopName } from './punch';
import { askedSpan, isLeaveAllDay, lastCheckOut, middleOf, permissionSpans, punchesByDay, shiftSpan, workSpan, type DayLeave, type DayPermission, type LeaveHalves, type PlacedPunch, type ShiftSpan, type Span, type WorkDay, type WorkShift } from './punch-days';

/** The result of a day. Worked out when somebody asks and never stored. No database here, and `now` always comes from outside. */
const MINUTE = 60_000;
/** Work above this in one day is extra time. */
const NORMAL_MINUTES = 8 * 60;
/** So much work in the half that is leave says nothing, such as staying to hand over. */
const MOST_ON_LEAVE = 60;
/**
 * From this day on one missed half waits for HR, and so does a shift on a holiday where no check-in is needed. The days before
 * it keep the result they had when this came.
 */
export const HALVES_WAIT_FROM = '2026-12-01';

export type HalfResult = 'PRESENT' | 'ABSENT' | 'LEAVE' | 'UNPAID_LEAVE' | 'OFF' | 'HOLIDAY';
export type DayState =
  | 'NO_ATTENDANCE' | 'COMING' | 'FREE' | 'STARTS_LATER' | 'NOT_IN' | 'WORKING' | 'NOT_CHECKED_OUT' | 'DONE' | 'NOT_COMPLETE' | 'NO_SHIFT' | 'TO_BE_MARKED';

export type Day = {
  date: string;
  state: DayState;
  /** Null while open. */
  first: HalfResult | null;
  second: HalfResult | null;
  kind: RosterDayKind;
  shift: Omit<WorkShift, 'graceMinutes'> | null;
  holiday: string | null;
  /** Also for a day still to come. */
  leave: LeaveHalves | null;
  /** Approved permission; left out without any. Also for a day still to come. */
  permissions?: DayPermission[];
  /** Only with permission: how many of its minutes the person was really away. The first ones are paid, as many as the permission has. */
  permissionMinutes?: number;
  /** The rest of these minutes. Neither is ever late or early. */
  unpaidMinutes?: number;
  /** What is worked of the shift, without the half on leave and without permission at its start or its end. Null without a shift, and when the whole day is leave. */
  workFrom: string | null;
  workTo: string | null;
  /** Where the person worked, else the home shop. */
  shop: ShopName | null;
  way: CheckInWay;
  /** The first check-in that counts, as an instant. */
  checkIn: string | null;
  /** The last check-out that counts. Null while the last check-in is still open. */
  checkOut: string | null;
  /** The last time for the check-out. */
  checkOutUntil: string | null;
  /** Closed automatically with this time. With a check-out beside it, there are two times: HR has to choose, or chose this one. */
  closedAt: string | null;
  waitingForHr: boolean;
  /** Only for HR: when the work ended is not settled. HR confirms a time, chooses one or types one. */
  endOpen?: boolean;
  /** Only for HR: they worked on leave. HR takes the leave back, or keeps the day. */
  cameOnLeave?: boolean;
  workedMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  extraMinutes: number;
  /** What the phone sent, never what HR typed. */
  punches: Punch[];
  /** The corrections of HR that count. */
  corrected: Corrected | null;
  /** Its month is closed, and this is the day as it was then. `changed`: by what came or changed since it would be another one now, and HR has not kept it as it was. `at`: when it was closed, only where extra time is worked out. */
  locked?: { month: string; changed: boolean; at?: Date };
  /** Only for HR: they looked at the day and left it as it is. Null when nobody did, or once something about the day has changed. */
  kept?: { reason: string; by: string | null; at: string } | null;
};

type Told<T extends Correction> = Pick<T, 'id' | 'reason' | 'by'> & { at: string };
/** The request behind the times, and who said yes to it. `kept`: HR kept the correction later, and `by` and `at` beside it say who and when. */
export type Answered = { asked: { checkIn: string | null; checkOut: string | null }; by: string | null; at: string; comment: string | null; kept: boolean };
export type Corrected = {
  /** `request`: the person asked for it, and the reason is theirs. A time they did not ask for stayed from before. */
  times: (Told<TimesCorrection> & { checkIn: string | null; checkOut: string | null; request: Answered | null }) | null;
  result: (Told<ResultCorrection> & Pick<ResultCorrection, 'first' | 'second'>) | null;
  /** Why HR has to look at the corrected day again. */
  lookAgain: LookAgain | null;
};

/** The automatic time that HR confirmed for a day, and when HR did. */
export type ConfirmedEnd = { time: Date; at: Date };

export type AttendanceFacts = {
  /** From two days before `from` to two days after `to`, like the check-ins. */
  days: WorkDay[];
  /** All of them, also those that do not count. */
  punches: PunchFacts[];
  /** By the day. */
  confirmed: Map<string, ConfirmedEnd>;
  /** By the day, in any order, also those that were undone. */
  corrections: Map<string, Correction[]>;
  /** By the day, in any order. */
  kept: Map<string, Kept[]>;
};
export type Asked = { from: string; to: string; now: Date; timeZone: string; forHr: boolean };

/** The results from `from` to `to`. */
export function attendanceDays({ days, punches, confirmed, corrections, kept }: AttendanceFacts, { from, to, ...asked }: Asked): Day[] {
  const placed = punchesByDay(days, { punches, corrections }, asked.timeZone);
  return days
    .filter(({ date }) => date >= from && date <= to)
    .map((day) => dayResult(day, placed.get(day.date) ?? [], confirmed.get(day.date) ?? null, asked, corrections.get(day.date), kept.get(day.date)));
}

/** What the table of the states says. */
type Outcome = Pick<Day, 'state' | 'first' | 'second' | 'waitingForHr'>;
const outcome = (state: DayState, waitingForHr = false, first: HalfResult | null = null, second = first): Outcome => ({ state, first, second, waitingForHr });

type AskedDay = Pick<Asked, 'now' | 'timeZone' | 'forHr'>;

const leaveHalf = (leave: DayLeave | null | undefined): HalfResult | null => (leave ? (leave.paid ? 'LEAVE' : 'UNPAID_LEAVE') : null);

/** `punches` are those of this day, in the order of their time. */
export function dayResult(day: WorkDay, placed: PlacedPunch[], confirmed: ConfirmedEnd | null, asked: AskedDay, corrections: Correction[] = [], keptLines: Kept[] = []): Day {
  const { times, result, newest } = standing(corrections);
  const punches = inTimeOnLeave(day, placed, times?.checkIn ?? null, asked.timeZone);
  const kept = keptOf(keptLines, day, punches, corrections);
  const { endOpen, cameOnLeave, awayIn, ...byDay } = byTimes(day, punches, { confirmed, typed: times, kept: kept !== null }, asked);
  const found = { ...byDay, ...(asked.forHr && { endOpen, cameOnLeave, kept: kept && { reason: kept.reason, by: kept.by, at: kept.at.toISOString() } }) };
  const withPermission = (one: Day): Day => (awayIn ? { ...one, ...awayIn([one.first === 'PRESENT', one.second === 'PRESENT']) } : one);
  if (!newest) return withPermission({ ...found, corrected: null });
  const told = { times: times && tellTimes(times), result: result && tellResult(result) };
  // A day without attendance never waits for HR.
  if (found.state === 'NO_ATTENDANCE') return withPermission({ ...found, corrected: { ...told, lookAgain: null } });
  const handed = result && { first: result.first && handedHalf(result.first, day), second: result.second && handedHalf(result.second, day) };
  // HR kept the day of leave after that, and so has seen what changed.
  const isSeen = day.leave !== null && kept !== null && kept.at > newest.at;
  const ofLeave = (half: 'first' | 'second') => leaveHalf(day.leave?.[half]);
  // A half that HR did not set is its leave, or what the work says. Leave that HR kept is stronger than a result from before.
  const halfOf = (half: 'first' | 'second') => (isSeen ? ofLeave(half) : null) ?? handed?.[half] ?? ofLeave(half) ?? found[half];
  const byHand = handed && outcome('DONE', endOpen || (cameOnLeave && !kept), halfOf('first'), halfOf('second'));
  const isOldResult = handed !== null && newest === times && takesPay(handed, found);
  const lookAgain = (isSeen ? null : lookAgainAt(newest, day, punches)) ?? (isOldResult ? 'TIMES_AFTER_RESULT' : null);
  const shown = { ...found, ...byHand };
  return withPermission({ ...shown, waitingForHr: shown.waitingForHr || lookAgain !== null, corrected: { ...told, lookAgain } });
}

/** By the whole shift a check-out can be too late that is in time once the work ends with the leave or a permission. */
function inTimeOnLeave(day: WorkDay, punches: PlacedPunch[], typedIn: Date | null, timeZone: string): PlacedPunch[] {
  if (!day.leave && !day.permissions) return punches;
  const shift = shiftSpan(day, timeZone);
  const work = workSpan(shift, day.leave, permissionSpans(day, timeZone));
  let lastIn: number | null = null;
  let typed = typedIn?.getTime() ?? null;
  return punches.map((punch) => {
    const time = punch.time.getTime();
    // As in punchesByDay.
    if (typed !== null && typed < wholeMinute(punch.time)) [lastIn, typed] = [typed, null];
    if (punch.kind === 'IN' && counts(punch)) lastIn = time;
    return punch.afterTime && lastIn !== null && time <= lastCheckOut(shift, lastIn, work)! ? { ...punch, afterTime: false } : punch;
  });
}

/** The result takes the pay of a half in which they worked, or of the whole day although they worked at some time. */
function takesPay(byHand: Pick<Outcome, 'first' | 'second'>, { first, second, workedMinutes }: Pick<Day, 'first' | 'second' | 'workedMinutes'>): boolean {
  const isCut = (half: HalfResult | null) => half === 'ABSENT' || half === 'UNPAID_LEAVE';
  const cut = [isCut(byHand.first), isCut(byHand.second)];
  return workedMinutes > 0 && (cut.every(Boolean) || [first, second].some((half, index) => cut[index] && half !== 'ABSENT'));
}

const tellTimes = ({ id, checkIn, checkOut, reason, by, at, request }: TimesCorrection) => ({
  id, checkIn: isoOf(checkIn), checkOut: isoOf(checkOut), reason, by, at: at.toISOString(),
  request: request ? { asked: { checkIn: isoOf(request.checkIn), checkOut: isoOf(request.checkOut) }, by: request.by, at: request.at.toISOString(), comment: request.comment, kept: request.kept } : null,
});
const tellResult = ({ id, first, second, reason, by, at }: ResultCorrection) => ({ id, first, second, reason, by, at: at.toISOString() });

/** `endOpen`: when the work ended is not settled, so a result by hand does not settle the day either. */
type FromTimes = Omit<Day, 'corrected' | 'endOpen' | 'cameOnLeave' | 'kept'> & {
  endOpen: boolean; cameOnLeave: boolean;
  /** The minutes of permission in the halves that turn out to be present: in an absent one nobody has used any. */
  awayIn?: (present: [boolean, boolean]) => Away;
};
/** What HR said about the day, without a result. */
type Said = { confirmed: ConfirmedEnd | null; typed: TimesCorrection | null; kept: boolean };

/** The day by its check-ins and the times HR typed. */
function byTimes(day: WorkDay, punches: PlacedPunch[], { confirmed, typed, kept }: Said, { now, timeZone, forHr }: AskedDay): FromTimes {
  const { date, kind, holiday, way, leave, permissions } = day;
  const shift = shiftSpan(day, timeZone);
  const allowed = permissionSpans(day, timeZone);
  const workTime = workSpan(shift, leave, allowed);
  // Without check-ins to compare with, all of it counts as away.
  const away = (spans: Span[] = []): Pick<FromTimes, 'awayIn'> | undefined => permissions && { awayIn: (present) => awayOf(allowed, spans, shift, present) };
  const empty = {
    leave, workFrom: isoAt(workTime?.from), workTo: isoAt(workTime?.to), cameOnLeave: false,
    date, kind, holiday, way, shift: day.shift && withoutGrace(day.shift), shop: day.shop,
    checkIn: null, checkOut: null, checkOutUntil: null, closedAt: null, workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0,
    punches: punches.map((punch) => showPunch(punch, now, forHr)), endOpen: false, ...(permissions && { permissions, ...away() }),
  };
  if (kind === 'NOT_WORKING' || !day.attendance) {
    const isOver = !isAfterToday(date, now, timeZone);
    return { ...empty, ...outcome('NO_ATTENDANCE', false, isOver ? leaveHalf(leave?.first) : null, isOver ? leaveHalf(leave?.second) : null) };
  }

  const counted = punches.filter(counts);
  const taps = typed ? withTyped(counted, typedTap('IN', typed.checkIn, typed), typedTap('OUT', typed.checkOut, typed), workTime?.to) : counted;
  const work = pairUp(taps, workTime?.to);
  const doubtful = new Set<Tap>(punches.filter((_, index) => empty.punches[index].state === 'TO_CHECK'));
  // With both times typed HR has settled every check-in, with one of them those that it replaced.
  // A check-out that was left out still waits: the work before it is in no minutes.
  const toCheck = (!(typed?.checkIn && typed.checkOut) && taps.some((tap) => doubtful.has(tap))) || (typed ? work.outLeftOut || (work.cameBack && !typed.checkOut) : work.leftOut);
  const came = {
    ...empty,
    shop: counted.find(({ place }) => place === 'AT_SHOP')?.shop ?? day.shop,
    checkIn: isoOf((work.pairs[0]?.in ?? work.open)?.time),
    checkOut: work.open ? null : isoOf((work.pairs.at(-1)?.out ?? taps.at(-1))?.time),
    workedMinutes: minutesOf(spansOf(work, null), shift?.rest),
  };
  // On a day with a shift only somebody who checks in by phone gets the result from the check-ins, or from times HR typed when both ends are there.
  if (workTime && way !== 'PHONE' && !(typed && work.pairs.length && !work.open)) {
    const result = !taps.length && isAfterToday(date, now, timeZone) ? outcome('COMING') : withLeave(withoutPhone(day, workTime, now, kept), leave);
    // Once HR has typed a check-in, its end is asked for here too.
    return { ...came, ...result, waitingForHr: result.waitingForHr || toCheck || typed !== null, endOpen: typed !== null && work.open !== null };
  }

  // Also a check-in that a typed one replaced: it still says that the person was there.
  const lastIn = lastCheckInOf([...counted, ...taps]);
  const until = lastCheckOut(shift, lastIn, workTime);
  const checkOutUntil = isoAt(until);
  if (!taps.length) return { ...came, checkOutUntil, ...withLeave(nobodyCame(day, { shift, work: workTime, allowed }, now, timeZone), leave) };

  const closing = typed?.checkOut ? { at: null, waits: false } : closingOf(work, punches, { shift: workTime, lastIn, until, forgotten: day.forgotten }, confirmed, now);
  const spans = spansOf(work, closing.at);
  const result = withLeave(byPunches(day, { shift, work: workTime, allowed }, work, spans, closing.at !== null, until, now), leave);
  const done = result.state === 'DONE';
  const cameOnLeave = done && isWorkOnLeave(day, spans, shift, timeZone);
  const twoEnds = done && !typed?.checkOut && work.pairs.length > 0 && taps.slice(-2).every(({ kind }) => kind === 'OUT');
  const workedMinutes = minutesOf(spans, shift?.rest);
  return {
    ...came, ...result, checkOutUntil, workedMinutes, cameOnLeave, ...away(spans),
    waitingForHr: result.waitingForHr || closing.waits || toCheck || (cameOnLeave && !kept),
    endOpen: closing.waits || twoEnds || (work.open !== null && closing.at === null && now.getTime() > until!),
    closedAt: closing.at === null ? null : new Date(closing.at).toISOString(),
    lateMinutes: workTime && came.checkIn ? lateMinutesOf({ ...workTime, rest: shift!.rest }, day.shift!.graceMinutes, wholeMinute(new Date(came.checkIn)), allowed) : 0,
    earlyMinutes: workTime && done ? missedIn({ from: Math.max(workTime.from, spans.at(-1)!.to), to: workTime.to }, shift!.rest, allowed) : 0,
    extraMinutes: done && !closing.waits ? Math.max(0, workedMinutes - NORMAL_MINUTES) : 0,
  };
}

const withoutGrace = ({ id, name, starts, ends, restFrom, restTo }: WorkShift) => ({ id, name, starts, ends, restFrom, restTo });
const isoOf = (time: Date | null | undefined): string | null => time?.toISOString() ?? null;
const isoAt = (time: number | null | undefined): string | null => (typeof time === 'number' ? new Date(time).toISOString() : null);
const isAfterToday = (date: string, now: Date, timeZone: string) => date > formatDay(businessDate(now, timeZone));
const lastCheckInOf = (taps: Tap[]): number | null => {
  const times = taps.filter(({ kind }) => kind === 'IN').map(({ time }) => time.getTime());
  return times.length ? Math.max(...times) : null;
};

/** A check-in or check-out of the phone, or a time HR typed. */
type Tap = Pick<PlacedPunch, 'kind' | 'time' | 'receivedAt' | 'decision'>;
const typedTap = (kind: Tap['kind'], time: Date | null, { at }: TimesCorrection): Tap | null => time && { kind, time, receivedAt: at, decision: null };

/**
 * Each check-in with its check-out. `leftOut`: a second check-in or check-out in a row. It does not count here, but for a
 * check-in after the end of the work.
 * `outLeftOut`: one of them is a check-out, so the work before it is in no minutes. `cameBack`: one is such a check-in.
 */
type Work<T = Tap> = { pairs: { in: T; out: T }[]; open: T | null; leftOut: boolean; outLeftOut: boolean; cameBack: boolean };

/**
 * `workTo`: the end of the work, when there is a shift. Somebody who comes back after it without a check-out before has worked
 * until then, as on a day that is closed automatically. When they really left nobody knows, so HR looks at it.
 */
export function pairUp<T extends Pick<Tap, 'kind' | 'time'>>(taps: T[], workTo: number | null = null): Work<T> {
  const work: Work<T> = { pairs: [], open: null, leftOut: false, outLeftOut: false, cameBack: false };
  for (const punch of taps) {
    if (punch.kind === 'IN' && work.open && workTo !== null && work.open.time.getTime() < workTo && punch.time.getTime() >= workTo) {
      work.pairs.push({ in: work.open, out: { ...punch, kind: 'OUT', time: new Date(workTo) } });
      work.open = punch;
      work.leftOut = true;
      work.cameBack = true;
    } else if (punch.kind === 'IN' && !work.open) work.open = punch;
    else if (punch.kind === 'OUT' && work.open) {
      work.pairs.push({ in: work.open, out: punch });
      work.open = null;
    } else {
      work.leftOut = true;
      if (punch.kind === 'OUT') work.outLeftOut = true;
    }
  }
  return work;
}

/** Once the day is over, a half on leave is leave, whatever the check-ins say. */
function withLeave(found: Outcome, leave: LeaveHalves | null): Outcome {
  return leave && found.state === 'DONE' ? { ...found, first: leaveHalf(leave.first) ?? found.first, second: leaveHalf(leave.second) ?? found.second } : found;
}

/** All day any work, and in half a day more than people stay without saying so. The rest is no work. */
function isWorkOnLeave({ date, shift: planned, leave }: WorkDay, spans: Span[], shift: ShiftSpan | null, timeZone: string): boolean {
  if (isLeaveAllDay(leave)) return true;
  if (!shift || !leave) return false;
  const middle = middleOf(shift);
  const half = leave.first ? { from: shift.from, to: middle } : { from: middle, to: shift.to };
  const asked = (leave.first ?? leave.second)?.asked;
  // Asked for as permission: work beside those times is what was agreed.
  return minutesOf(spans, shift.rest, asked ? shared(half, askedSpan(date, planned!, asked, timeZone)) : half) > MOST_ON_LEAVE;
}

function withoutPhone({ date, way, holiday }: WorkDay, shift: Span, now: Date, kept: boolean): Outcome {
  const begun = now.getTime() >= shift.from;
  // Nothing says whether they worked, and a paid holiday stays one.
  if (holiday !== null && (way === 'HR_MARKS' || date >= HALVES_WAIT_FROM)) return kept ? outcome('FREE', false, 'HOLIDAY') : outcome('TO_BE_MARKED', begun, 'HOLIDAY');
  if (way === 'HR_MARKS') return outcome('TO_BE_MARKED', begun);
  return begun ? outcome('DONE', false, 'PRESENT') : outcome('STARTS_LATER');
}

function nobodyCame({ date, kind, holiday, leave }: WorkDay, { shift, work, allowed }: Planned, now: Date, timeZone: string): Outcome {
  if (isAfterToday(date, now, timeZone)) return outcome('COMING');
  if (isLeaveAllDay(leave)) return outcome('DONE');
  if (kind === 'OFF' || kind === 'HOLIDAY') return outcome('FREE', false, kind);
  if (!shift || !work) return outcome('NO_SHIFT', true);
  if (now.getTime() < work.from) return outcome('STARTS_LATER');
  const [first, second] = halvesOf([], shift, allowed);
  // Permission covers everything that was left to work.
  if ((leave?.first || first === 'PRESENT') && (leave?.second || second === 'PRESENT')) return outcome('DONE', false, first, second);
  // Until the end of the next day a check-in without internet can still arrive.
  const absentFrom = startOfDayIn(formatDay(dayAfter(dayAfter(parseDay(date)))), timeZone);
  if (now < absentFrom) return outcome('NOT_IN');
  // Somebody who had a shift on a paid holiday and did not come keeps the holiday.
  return holiday === null ? outcome('DONE', true, first, second) : outcome('FREE', false, 'HOLIDAY');
}

type Planned = { shift: ShiftSpan | null; /** What of it is worked. */ work: Span | null; allowed: Allowed[] };
function byPunches(day: WorkDay, { shift, work, allowed }: Planned, { open }: Work, spans: Span[], closed: boolean, until: number | null, now: Date): Outcome {
  // Also between two check-ins, such as for lunch.
  if (work && now.getTime() < work.to) return outcome('WORKING');
  if (open && !closed) {
    if (now.getTime() > until!) return outcome('NOT_COMPLETE', true);
    return outcome(work ? 'NOT_CHECKED_OUT' : 'WORKING');
  }
  if (!spans.length) return outcome('NOT_COMPLETE', true);
  const free = neverCut(day);
  if (free) return outcome('DONE', false, free);
  if (isLeaveAllDay(day.leave)) return outcome('DONE');
  if (!shift) return outcome('DONE', true);
  const [first, second] = halvesOf(spans, shift, allowed);
  const missed = [day.leave?.first ? null : first, day.leave?.second ? null : second].filter((half) => half === 'ABSENT').length;
  // An absent half is not paid, so HR says something about it.
  return outcome('DONE', missed === 2 || (missed === 1 && day.date >= HALVES_WAIT_FROM), first, second);
}

type Ending = Pick<WorkDay, 'forgotten'> & { shift: Span | null; lastIn: number | null; until: number | null };

/**
 * The automatic end of the work, null when none counts, and whether HR still has to settle the end. A real check-out takes
 * the place of an automatic time, unless HR confirmed that time and did not accept the check-out afterwards. `lastIn` can be
 * one that was left out: it still says that the person was there.
 */
function closingOf(work: Work, punches: PlacedPunch[], { shift, lastIn, until, forgotten }: Ending, confirmed: ConfirmedEnd | null, now: Date): { at: number | null; waits: boolean } {
  const out = work.open ? null : work.pairs.at(-1)?.out ?? null;
  const automatic = shift && lastIn !== null && lastIn < shift.to ? shift.to : null;
  const stillConfirmed = confirmed !== null && confirmed.time.getTime() === automatic;
  const cameAfter = ({ receivedAt }: Pick<PlacedPunch, 'receivedAt'>) => confirmed !== null && receivedAt > confirmed.at;
  if (!out) {
    if (automatic === null || now.getTime() <= until!) return { at: null, waits: false };
    // The day is not complete then. A time that HR confirmed goes on, also when the setting was changed later that day.
    if (forgotten === 'LEAVE_OPEN' && !stillConfirmed) return { at: null, waits: false };
    const refusedAfter = punches.some((punch) => punch.kind === 'OUT' && punch.refused && !punch.decision && cameAfter(punch));
    return { at: automatic, waits: !stillConfirmed || refusedAfter };
  }
  if (!confirmed || (out.decision?.state === 'ACCEPTED' && out.decision.at > confirmed.at)) return { at: null, waits: false };
  // HR confirmed the end of a later check-in and then rejected that one: the time goes with it. What came last counts.
  const wentWith = punches.some((punch) => {
    const { kind, time, decision } = punch;
    return kind === 'IN' && time > out.time && !cameAfter(punch) && decision?.state === 'REJECTED' && decision.at > confirmed.at && decision.at >= out.receivedAt;
  });
  return stillConfirmed && !wentWith ? { at: automatic, waits: cameAfter(out) } : { at: null, waits: true };
}

/** The time worked, from check-in to check-out. `closedAt` ends the last one. */
function spansOf({ pairs, open }: Work, closedAt: number | null): Span[] {
  const spans = pairs.map((pair) => ({ from: wholeMinute(pair.in.time), to: wholeMinute(pair.out.time) }));
  if (closedAt === null) return spans;
  const last = open ? { from: wholeMinute(open.time) } : spans.pop()!;
  return [...spans, { from: last.from, to: closedAt }];
}

/** The time worked on a day as it is shown: from its check-ins, the times HR typed, and the automatic end. */
export function spansIn({ punches, corrected, closedAt, workTo }: Pick<Day, 'punches' | 'corrected' | 'closedAt' | 'workTo'>): Span[] {
  const typed = (kind: Tap['kind'], time: string | null | undefined): Tap | null => (time ? { kind, time: new Date(time), receivedAt: new Date(corrected!.times!.at), decision: null } : null);
  const counted: Tap[] = punches.filter(isCounted).map(({ kind, time, receivedAt }) => ({ kind, time: new Date(time), receivedAt: new Date(receivedAt), decision: null }));
  const end = workTo === null ? null : Date.parse(workTo);
  const work = pairUp(withTyped(counted, typed('IN', corrected?.times?.checkIn), typed('OUT', corrected?.times?.checkOut), end), end);
  // A closed end beside a check-out counts only while HR has not chosen: then the check-out does.
  const isClosed = closedAt !== null && !corrected?.times?.checkOut && (work.open !== null || work.pairs.length > 0);
  return spansOf(work, isClosed ? Date.parse(closedAt) : null);
}

const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));

/** The minutes of the spans that lie inside `within`, without the rest. */
export function minutesOf(spans: Span[], rest: Span | null = null, within: Span = { from: -Infinity, to: Infinity }): number {
  const inside = (span: Span): Span => ({ from: Math.max(span.from, within.from), to: Math.min(span.to, within.to) });
  return spans.map(inside).reduce((sum, span) => sum + (Math.max(0, span.to - span.from) - (rest ? overlap(span, rest) : 0)) / MINUTE, 0);
}

const halfSpans = ({ rest, ...shift }: ShiftSpan): [Span, Span] => {
  const middle = middleOf({ ...shift, rest });
  return [{ from: shift.from, to: middle }, { from: middle, to: shift.to }];
};

/**
 * Work outside the shift is in neither half: it would hide one that was missed. Permission makes a half without work present only
 * when it covers all of it: otherwise the rest of the half was missed, and HR has to hear of that.
 */
function halvesOf(spans: Span[], shift: ShiftSpan, allowed: Allowed[]): HalfResult[] {
  const { rest } = shift;
  const isCovered = (half: Span) => allowed.length > 0 && minutesOf(allowed.map(({ span }) => span), rest, half) >= minutesOf([half], rest);
  return halfSpans(shift).map((half) => (minutesOf(spans, rest, half) > 0 || isCovered(half) ? 'PRESENT' : 'ABSENT'));
}

type Allowed = ReturnType<typeof permissionSpans>[number];
const shared = (a: Span, b: Span): Span => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) });

type Away = Required<Pick<Day, 'permissionMinutes' | 'unpaidMinutes'>>;
/** The minutes inside the permissions that were not worked and are no rest, in the halves that are present. */
function awayOf(allowed: Allowed[], spans: Span[], shift: ShiftSpan | null, present: [boolean, boolean]): Away {
  const halves = shift ? halfSpans(shift).filter((_, index) => present[index]) : [];
  const each = allowed.map(({ span, paidMinutes }) => {
    const minutes = halves.map((half) => shared(span, half)).reduce((sum, part) => sum + minutesOf([part], shift?.rest) - minutesOf(spans, shift?.rest, part), 0);
    return { paid: Math.min(minutes, paidMinutes), minutes };
  });
  const paid = each.reduce((sum, one) => sum + one.paid, 0);
  return { permissionMinutes: paid, unpaidMinutes: each.reduce((sum, { minutes }) => sum + minutes, 0) - paid };
}

/** The minutes of a time that was not worked, without the rest and without permission. */
const missedIn = (missed: Span, rest: Span | null, allowed: Allowed[]): number => minutesOf([missed], rest) - minutesOf(allowed.map(({ span }) => span), rest, missed);

/** After the grace minutes, and then from the start of the shift. The rest is not missed. */
function lateMinutesOf(shift: ShiftSpan, graceMinutes: number, checkIn: number, allowed: Allowed[]): number {
  if ((checkIn - shift.from) / MINUTE <= graceMinutes) return 0;
  return missedIn({ from: shift.from, to: Math.min(checkIn, shift.to) }, shift.rest, allowed);
}

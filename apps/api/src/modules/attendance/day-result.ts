import { businessDate, startOfDayIn } from '../../common/utils/business-date';
import type { RosterDayKind } from '../hr-setup/roster-day';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import type { CheckInWay } from './check-in-rule';
import { handedHalf, keptOf, lookAgainAt, neverCut, standing, withTyped, type Correction, type Kept, type LookAgain, type ResultCorrection, type TimesCorrection } from './corrections';
import { counts, showPunch, wholeMinute, type Punch, type PunchFacts, type ShopName } from './punch';
import { lastCheckOut, middleOf, punchesByDay, shiftSpan, workSpan, type DayLeave, type LeaveHalves, type PlacedPunch, type ShiftSpan, type Span, type WorkDay, type WorkShift } from './punch-days';

/** The result of a day. Worked out when somebody asks and never stored. No database here, and `now` always comes from outside. */
const MINUTE = 60_000;
/** Work above this in one day is extra time. */
const NORMAL_MINUTES = 8 * 60;
/** Work above this in a half on leave waits for HR. On a whole day of leave any work does. */
const LITTLE_MINUTES = 60;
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
  /** Where the person worked, else the home shop. */
  shop: ShopName | null;
  way: CheckInWay;
  /** The approved leave, also of a day to come. */
  leave: LeaveHalves | null;
  /** The shift without the half on leave, as instants. Null without a shift, and when the whole day is leave. */
  workFrom: string | null;
  workTo: string | null;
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
  const placed = punchesByDay(days, punches, asked.timeZone);
  return days
    .filter(({ date }) => date >= from && date <= to)
    .map((day) => dayResult(day, placed.get(day.date) ?? [], confirmed.get(day.date) ?? null, asked, corrections.get(day.date), kept.get(day.date)));
}

/** What the table of the states says. */
type Outcome = Pick<Day, 'state' | 'first' | 'second' | 'waitingForHr'>;
const outcome = (state: DayState, waitingForHr = false, first: HalfResult | null = null, second = first): Outcome => ({ state, first, second, waitingForHr });

type AskedDay = Pick<Asked, 'now' | 'timeZone' | 'forHr'>;

/** `punches` are those of this day, in the order of their time. */
export function dayResult(day: WorkDay, punches: PlacedPunch[], confirmed: ConfirmedEnd | null, asked: AskedDay, corrections: Correction[] = [], keptLines: Kept[] = []): Day {
  const { times, result, newest } = standing(corrections);
  const kept = keptOf(keptLines, day, punches, corrections);
  const { endOpen, cameOnLeave, ...byDay } = byTimes(day, inTime(day, punches, asked.timeZone), { confirmed, typed: times, kept: kept !== null }, asked);
  const found = { ...byDay, ...(asked.forHr && { endOpen, cameOnLeave, kept: kept && { reason: kept.reason, by: kept.by, at: kept.at.toISOString() } }) };
  if (!newest) return { ...found, corrected: null };
  const told = { times: times && tellTimes(times), result: result && tellResult(result) };
  // A day without attendance never waits for HR.
  if (found.state === 'NO_ATTENDANCE') return { ...found, corrected: { ...told, lookAgain: null } };
  const settled = (half: 'first' | 'second') => (result![half] ? handedHalf(result![half], day) : leaveOf(day.leave?.[half]) ?? found[half]);
  const byHand = result && outcome('DONE', endOpen || (cameOnLeave && !kept), settled('first'), settled('second'));
  const isOldResult = result !== null && newest === times && takesPay(result, day, found);
  const changed = lookAgainAt(newest, day, punches);
  // A day that HR kept after the correction was kept as it is now.
  const isSettled = changed === 'DAY_CHANGED' && kept !== null && kept.at > newest.at;
  const lookAgain = (isSettled ? null : changed) ?? (isOldResult ? 'TIMES_AFTER_RESULT' : null);
  const shown = { ...found, ...byHand };
  return { ...shown, waitingForHr: shown.waitingForHr || lookAgain !== null, corrected: { ...told, lookAgain } };
}

/** The result takes the pay of a half in which they worked, or of the whole day although they worked at some time. */
function takesPay(byHand: ResultCorrection, day: WorkDay, { first, second, workedMinutes }: Pick<Day, 'first' | 'second' | 'workedMinutes'>): boolean {
  const cut = [byHand.first, byHand.second].map((half) => half !== null && ['ABSENT', 'UNPAID_LEAVE'].includes(handedHalf(half, day)));
  return workedMinutes > 0 && (cut.every(Boolean) || [first, second].some((half, index) => cut[index] && half !== 'ABSENT'));
}

const tellTimes = ({ id, checkIn, checkOut, reason, by, at, request }: TimesCorrection) => ({
  id, checkIn: isoOf(checkIn), checkOut: isoOf(checkOut), reason, by, at: at.toISOString(),
  request: request ? { asked: { checkIn: isoOf(request.checkIn), checkOut: isoOf(request.checkOut) }, by: request.by, at: request.at.toISOString(), comment: request.comment, kept: request.kept } : null,
});
const tellResult = ({ id, first, second, reason, by, at }: ResultCorrection) => ({ id, first, second, reason, by, at: at.toISOString() });

/** What a half on leave is; null for one that is not. */
const leaveOf = (leave: DayLeave | null | undefined): 'LEAVE' | 'UNPAID_LEAVE' | null => (leave ? (leave.paid ? 'LEAVE' : 'UNPAID_LEAVE') : null);

/** With leave there can be more time for the check-out: the mark goes from one that is in time then. */
function inTime(day: WorkDay, punches: PlacedPunch[], timeZone: string): PlacedPunch[] {
  if (!day.leave || !punches.some(({ afterTime }) => afterTime)) return punches;
  const shift = shiftSpan(day, timeZone);
  return punches.map((punch, index) => {
    const lastIn = lastCheckInOf(punches.slice(0, index).filter(counts));
    return punch.afterTime && lastIn !== null && punch.time.getTime() <= lastCheckOut(shift, lastIn, workSpan(shift, day.leave))! ? { ...punch, afterTime: false } : punch;
  });
}

/** `endOpen`: when the work ended is not settled, so a result by hand does not settle the day either. */
type FromTimes = Omit<Day, 'corrected' | 'endOpen' | 'cameOnLeave' | 'kept'> & { endOpen: boolean; cameOnLeave: boolean };
/** What HR said about the day, without a result. */
type Said = { confirmed: ConfirmedEnd | null; typed: TimesCorrection | null; kept: boolean };

/** The day by its check-ins and the times HR typed. */
function byTimes(day: WorkDay, punches: PlacedPunch[], { confirmed, typed, kept }: Said, { now, timeZone, forHr }: AskedDay): FromTimes {
  const { date, kind, holiday, way, leave } = day;
  const shift = shiftSpan(day, timeZone);
  const work = workSpan(shift, leave);
  const allDay = Boolean(leave?.first && leave.second);
  const empty = {
    date, kind, holiday, way, leave, workFrom: work && new Date(work.from).toISOString(), workTo: work && new Date(work.to).toISOString(), shift: day.shift && withoutGrace(day.shift), shop: day.shop,
    checkIn: null, checkOut: null, checkOutUntil: null, closedAt: null, workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0,
    punches: punches.map((punch) => showPunch(punch, now, forHr)), endOpen: false, cameOnLeave: false,
  };
  if (kind === 'NOT_WORKING' || !day.attendance) {
    const come = isAfterToday(date, now, timeZone) ? null : leave;
    return { ...empty, ...outcome('NO_ATTENDANCE', false, leaveOf(come?.first), leaveOf(come?.second)) };
  }

  const counted = punches.filter(counts);
  const taps = typed ? withTyped(counted, typedTap('IN', typed.checkIn, typed), typedTap('OUT', typed.checkOut, typed)) : counted;
  const pairs = pairUp(taps);
  const doubtful = new Set<Tap>(punches.filter((_, index) => empty.punches[index].state === 'TO_CHECK'));
  // With both times typed HR has settled every check-in, with one of them those that it replaced.
  // A check-out that was left out still waits: the work before it is in no minutes.
  const toCheck = (!(typed?.checkIn && typed.checkOut) && taps.some((tap) => doubtful.has(tap))) || (typed ? pairs.outLeftOut : pairs.leftOut);
  const came = {
    ...empty,
    shop: counted.find(({ place }) => place === 'AT_SHOP')?.shop ?? day.shop,
    checkIn: isoOf((pairs.pairs[0]?.in ?? pairs.open)?.time),
    checkOut: pairs.open ? null : isoOf((pairs.pairs.at(-1)?.out ?? taps.at(-1))?.time),
    workedMinutes: minutesOf(spansOf(pairs, null), shift?.rest),
  };
  // On a day with a shift only somebody who checks in by phone gets the result from the check-ins, or from times HR typed when both ends are there.
  if (work && way !== 'PHONE' && !(typed && pairs.pairs.length && !pairs.open)) {
    const result = !taps.length && isAfterToday(date, now, timeZone) ? outcome('COMING') : withoutPhone(day, work, now, kept);
    // Once HR has typed a check-in, its end is asked for here too.
    return { ...came, ...result, waitingForHr: result.waitingForHr || toCheck || typed !== null, endOpen: typed !== null && pairs.open !== null };
  }

  // Also a check-in that a typed one replaced: it still says that the person was there.
  const lastIn = lastCheckInOf([...counted, ...taps]);
  const until = lastCheckOut(shift, lastIn, work);
  const checkOutUntil = until === null ? null : new Date(until).toISOString();
  if (!taps.length) return { ...came, checkOutUntil, ...nobodyCame(day, work, now, timeZone) };

  const closing = typed?.checkOut ? { at: null, waits: false } : closingOf(pairs, punches, { work, lastIn, until, forgotten: day.forgotten }, confirmed, now);
  const spans = spansOf(pairs, closing.at);
  const result = byPunches(day, { shift, work }, pairs, spans, closing.at !== null, until, now);
  const done = result.state === 'DONE';
  const twoEnds = done && !typed?.checkOut && pairs.pairs.length > 0 && taps.slice(-2).every(({ kind }) => kind === 'OUT');
  const workedMinutes = minutesOf(spans, shift?.rest);
  const cameOnLeave = done && leave !== null && (allDay || (shift !== null && minutesOf(spans, shift.rest, halfOf(shift, leave.first ? 'first' : 'second')) > LITTLE_MINUTES));
  return {
    ...came, ...result, checkOutUntil, workedMinutes,
    waitingForHr: result.waitingForHr || closing.waits || toCheck || (cameOnLeave && !kept), cameOnLeave,
    endOpen: closing.waits || twoEnds || (pairs.open !== null && closing.at === null && now.getTime() > until!),
    closedAt: closing.at === null ? null : new Date(closing.at).toISOString(),
    lateMinutes: work && came.checkIn ? lateMinutesOf({ ...work, rest: shift!.rest }, day.shift!.graceMinutes, wholeMinute(new Date(came.checkIn))) : 0,
    earlyMinutes: work && done ? minutesOf([{ from: Math.max(work.from, spans.at(-1)!.to), to: work.to }], shift!.rest) : 0,
    extraMinutes: done && !closing.waits ? Math.max(0, workedMinutes - NORMAL_MINUTES) : 0,
  };
}

const withoutGrace = ({ id, name, starts, ends, restFrom, restTo }: WorkShift) => ({ id, name, starts, ends, restFrom, restTo });
const isoOf = (time: Date | null | undefined): string | null => time?.toISOString() ?? null;
const isAfterToday = (date: string, now: Date, timeZone: string) => date > formatDay(businessDate(now, timeZone));
const lastCheckInOf = (taps: Tap[]): number | null => {
  const times = taps.filter(({ kind }) => kind === 'IN').map(({ time }) => time.getTime());
  return times.length ? Math.max(...times) : null;
};

/** A check-in or check-out of the phone, or a time HR typed. */
type Tap = Pick<PlacedPunch, 'kind' | 'time' | 'receivedAt' | 'decision'>;
const typedTap = (kind: Tap['kind'], time: Date | null, { at }: TimesCorrection): Tap | null => time && { kind, time, receivedAt: at, decision: null };

/**
 * Each check-in with its check-out. `leftOut`: a second check-in or check-out in a row, which does not count here.
 * `outLeftOut`: one of them is a check-out, so the work before it is in no minutes.
 */
type Work<T = Tap> = { pairs: { in: T; out: T }[]; open: T | null; leftOut: boolean; outLeftOut: boolean };

export function pairUp<T extends Pick<Tap, 'kind'>>(taps: T[]): Work<T> {
  const work: Work<T> = { pairs: [], open: null, leftOut: false, outLeftOut: false };
  for (const punch of taps) {
    if (punch.kind === 'IN' && !work.open) work.open = punch;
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

/** The day is over, with this result for the halves that are not leave. */
const over = ({ leave }: WorkDay, waits: boolean, first: HalfResult | null, second = first): Outcome => outcome('DONE', waits, leaveOf(leave?.first) ?? first, leaveOf(leave?.second) ?? second);

/** `work`: the shift without the half on leave. */
function withoutPhone(day: WorkDay, work: Span, now: Date, kept: boolean): Outcome {
  const { date, way, holiday } = day;
  const begun = now.getTime() >= work.from;
  // Nothing says whether they worked, and a paid holiday stays one.
  if (holiday !== null && (way === 'HR_MARKS' || date >= HALVES_WAIT_FROM)) return kept ? outcome('FREE', false, 'HOLIDAY') : outcome('TO_BE_MARKED', begun, 'HOLIDAY');
  if (way === 'HR_MARKS') return outcome('TO_BE_MARKED', begun);
  return begun ? over(day, false, 'PRESENT') : outcome('STARTS_LATER');
}

function nobodyCame(day: WorkDay, work: Span | null, now: Date, timeZone: string): Outcome {
  const { date, kind, holiday, leave } = day;
  if (isAfterToday(date, now, timeZone)) return outcome('COMING');
  if (kind === 'OFF' || kind === 'HOLIDAY') return outcome('FREE', false, kind);
  if (leave?.first && leave.second) return over(day, false, null);
  if (!work) return outcome('NO_SHIFT', true);
  if (now.getTime() < work.from) return outcome('STARTS_LATER');
  // Until the end of the next day a check-in without internet can still arrive.
  const absentFrom = startOfDayIn(formatDay(dayAfter(dayAfter(parseDay(date)))), timeZone);
  if (now < absentFrom) return outcome('NOT_IN');
  // Somebody who had a shift on a paid holiday and did not come keeps the holiday.
  return holiday === null ? over(day, true, 'ABSENT') : outcome('FREE', false, 'HOLIDAY');
}

function byPunches(day: WorkDay, { shift, work }: { shift: ShiftSpan | null; work: Span | null }, { open }: Work, spans: Span[], closed: boolean, until: number | null, now: Date): Outcome {
  // Also between two check-ins, such as for lunch.
  if (work && now.getTime() < work.to) return outcome('WORKING');
  if (open && !closed) {
    if (now.getTime() > until!) return outcome('NOT_COMPLETE', true);
    return outcome(work ? 'NOT_CHECKED_OUT' : 'WORKING');
  }
  if (!spans.length) return outcome('NOT_COMPLETE', true);
  const free = neverCut(day);
  if (free) return outcome('DONE', false, free);
  if (day.leave?.first && day.leave.second) return over(day, false, null);
  if (!shift) return over(day, true, null);
  const result = over(day, false, halfResult(spans, shift, 'first'), halfResult(spans, shift, 'second'));
  const missed = [result.first, result.second].filter((half) => half === 'ABSENT').length;
  // An absent half is not paid, so HR says something about it.
  return { ...result, waitingForHr: missed === 2 || (missed === 1 && (day.leave !== null || day.date >= HALVES_WAIT_FROM)) };
}

type Ending = Pick<WorkDay, 'forgotten'> & { work: Span | null; lastIn: number | null; until: number | null };

/**
 * The automatic end of the work, null when none counts, and whether HR still has to settle the end. A real check-out takes
 * the place of an automatic time, unless HR confirmed that time and did not accept the check-out afterwards. `lastIn` can be
 * one that was left out: it still says that the person was there.
 */
function closingOf({ pairs, open }: Work, punches: PlacedPunch[], { work, lastIn, until, forgotten }: Ending, confirmed: ConfirmedEnd | null, now: Date): { at: number | null; waits: boolean } {
  const out = open ? null : pairs.at(-1)?.out ?? null;
  const automatic = work && lastIn !== null && lastIn < work.to ? work.to : null;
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

const overlap = (a: Span, b: Span) => Math.max(0, Math.min(a.to, b.to) - Math.max(a.from, b.from));

/** The minutes of the spans that lie inside `within`, without the rest. */
function minutesOf(spans: Span[], rest: Span | null = null, within: Span = { from: -Infinity, to: Infinity }): number {
  const inside = (span: Span): Span => ({ from: Math.max(span.from, within.from), to: Math.min(span.to, within.to) });
  return spans.map(inside).reduce((sum, span) => sum + (Math.max(0, span.to - span.from) - (rest ? overlap(span, rest) : 0)) / MINUTE, 0);
}

const halfOf = (shift: ShiftSpan, half: 'first' | 'second'): Span => (half === 'first' ? { from: shift.from, to: middleOf(shift) } : { from: middleOf(shift), to: shift.to });

/** Work outside the shift is in neither half: it would hide one that was missed. */
const halfResult = (spans: Span[], shift: ShiftSpan, half: 'first' | 'second'): HalfResult => (minutesOf(spans, shift.rest, halfOf(shift, half)) > 0 ? 'PRESENT' : 'ABSENT');

/** After the grace minutes, and then from the start of the work. The rest is not missed. `shift`: without the half on leave. */
function lateMinutesOf(shift: ShiftSpan, graceMinutes: number, checkIn: number): number {
  if ((checkIn - shift.from) / MINUTE <= graceMinutes) return 0;
  return minutesOf([{ from: shift.from, to: Math.min(checkIn, shift.to) }], shift.rest);
}

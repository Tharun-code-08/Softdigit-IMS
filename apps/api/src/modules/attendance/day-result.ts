import { businessDate, startOfDayIn } from '../../common/utils/business-date';
import type { RosterDayKind } from '../hr-setup/roster-day';
import { dayAfter, formatDay, parseDay } from '../payroll/pay-lines';
import type { CheckInWay } from './check-in-rule';
import { counts, showPunch, type Punch, type PunchFacts, type ShopName } from './punch';
import { lastCheckOut, punchesByDay, shiftSpan, type PlacedPunch, type ShiftSpan, type Span, type WorkDay, type WorkShift } from './punch-days';

/** The result of a day. Worked out when somebody asks and never stored. No database here, and `now` always comes from outside. */
const MINUTE = 60_000;
/** Work above this in one day is extra time. */
const NORMAL_MINUTES = 8 * 60;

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
  /** The first check-in that counts, as an instant. */
  checkIn: string | null;
  /** The last check-out that counts. Null while the last check-in is still open. */
  checkOut: string | null;
  /** The last time for the check-out. */
  checkOutUntil: string | null;
  /** Closed automatically with this time. With a check-out beside it, there are two times: HR has to choose, or chose this one. */
  closedAt: string | null;
  waitingForHr: boolean;
  workedMinutes: number;
  lateMinutes: number;
  earlyMinutes: number;
  extraMinutes: number;
  punches: Punch[];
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
};
export type Asked = { from: string; to: string; now: Date; timeZone: string; forHr: boolean };

/** The results from `from` to `to`. */
export function attendanceDays({ days, punches, confirmed }: AttendanceFacts, { from, to, ...asked }: Asked): Day[] {
  const placed = punchesByDay(days, punches, asked.timeZone);
  return days
    .filter(({ date }) => date >= from && date <= to)
    .map((day) => dayResult(day, placed.get(day.date) ?? [], confirmed.get(day.date) ?? null, asked));
}

/** What the table of the states says. */
type Outcome = Pick<Day, 'state' | 'first' | 'second' | 'waitingForHr'>;
const outcome = (state: DayState, waitingForHr = false, first: HalfResult | null = null, second = first): Outcome => ({ state, first, second, waitingForHr });

/** `punches` are those of this day, in the order of their time. */
export function dayResult(day: WorkDay, punches: PlacedPunch[], confirmed: ConfirmedEnd | null, { now, timeZone, forHr }: Pick<Asked, 'now' | 'timeZone' | 'forHr'>): Day {
  const { date, kind, holiday, way } = day;
  const empty = {
    date, kind, holiday, way, shift: day.shift && withoutGrace(day.shift), shop: day.shop,
    checkIn: null, checkOut: null, checkOutUntil: null, closedAt: null, workedMinutes: 0, lateMinutes: 0, earlyMinutes: 0, extraMinutes: 0,
    punches: punches.map((punch) => showPunch(punch, now, forHr)),
  };
  if (kind === 'NOT_WORKING' || !day.attendance) return { ...empty, ...outcome('NO_ATTENDANCE') };

  const shift = shiftSpan(day, timeZone);
  const counted = punches.filter(counts);
  const work = pairUp(counted);
  const toCheck = work.leftOut || empty.punches.some(({ state }) => state === 'TO_CHECK');
  const came = {
    ...empty,
    shop: counted.find(({ place }) => place === 'AT_SHOP')?.shop ?? day.shop,
    checkIn: isoOf((work.pairs[0]?.in ?? work.open)?.time),
    checkOut: work.open ? null : isoOf((work.pairs.at(-1)?.out ?? counted.at(-1))?.time),
    workedMinutes: minutesOf(spansOf(work, null), shift?.rest),
  };
  // On a day with a shift only somebody who checks in by phone gets the result from the check-ins.
  if (shift && way !== 'PHONE') {
    const result = !counted.length && isAfterToday(date, now, timeZone) ? outcome('COMING') : withoutPhone(way, shift, now);
    return { ...came, ...result, waitingForHr: result.waitingForHr || toCheck };
  }

  const lastIn = lastCheckInOf(counted);
  const until = lastCheckOut(shift, lastIn);
  const checkOutUntil = until === null ? null : new Date(until).toISOString();
  if (!counted.length) return { ...came, checkOutUntil, ...nobodyCame(day, shift, now, timeZone) };

  const closing = closingOf(work, punches, shift, { lastIn, until }, confirmed, now);
  const spans = spansOf(work, closing.at);
  const result = byPunches(day, shift, work, spans, closing.at !== null, until, now);
  const done = result.state === 'DONE';
  const workedMinutes = minutesOf(spans, shift?.rest);
  return {
    ...came, ...result, checkOutUntil, workedMinutes,
    waitingForHr: result.waitingForHr || closing.waits || toCheck,
    closedAt: closing.at === null ? null : new Date(closing.at).toISOString(),
    lateMinutes: shift && came.checkIn ? lateMinutesOf(shift, day.shift!.graceMinutes, wholeMinute(new Date(came.checkIn))) : 0,
    earlyMinutes: shift && done ? minutesOf([{ from: Math.max(shift.from, spans.at(-1)!.to), to: shift.to }], shift.rest) : 0,
    extraMinutes: done && !closing.waits ? Math.max(0, workedMinutes - NORMAL_MINUTES) : 0,
  };
}

const withoutGrace = ({ id, name, starts, ends, restFrom, restTo }: WorkShift) => ({ id, name, starts, ends, restFrom, restTo });
const isoOf = (time: Date | undefined): string | null => time?.toISOString() ?? null;
const isAfterToday = (date: string, now: Date, timeZone: string) => date > formatDay(businessDate(now, timeZone));
const lastCheckInOf = (counted: PlacedPunch[]): number | null => counted.filter(({ kind }) => kind === 'IN').at(-1)?.time.getTime() ?? null;

/** Each check-in with its check-out. `leftOut`: a second check-in or check-out in a row, which does not count here. */
type Work = { pairs: { in: PlacedPunch; out: PlacedPunch }[]; open: PlacedPunch | null; leftOut: boolean };

function pairUp(counted: PlacedPunch[]): Work {
  const work: Work = { pairs: [], open: null, leftOut: false };
  for (const punch of counted) {
    if (punch.kind === 'IN' && !work.open) work.open = punch;
    else if (punch.kind === 'OUT' && work.open) {
      work.pairs.push({ in: work.open, out: punch });
      work.open = null;
    } else work.leftOut = true;
  }
  return work;
}

function withoutPhone(way: CheckInWay, shift: Span, now: Date): Outcome {
  const begun = now.getTime() >= shift.from;
  if (way === 'HR_MARKS') return outcome('TO_BE_MARKED', begun);
  return begun ? outcome('DONE', false, 'PRESENT') : outcome('STARTS_LATER');
}

function nobodyCame({ date, kind }: WorkDay, shift: Span | null, now: Date, timeZone: string): Outcome {
  if (isAfterToday(date, now, timeZone)) return outcome('COMING');
  if (kind === 'OFF' || kind === 'HOLIDAY') return outcome('FREE', false, kind);
  if (!shift) return outcome('NO_SHIFT', true);
  if (now.getTime() < shift.from) return outcome('STARTS_LATER');
  // Until the end of the next day a check-in without internet can still arrive.
  const absentFrom = startOfDayIn(formatDay(dayAfter(dayAfter(parseDay(date)))), timeZone);
  return now < absentFrom ? outcome('NOT_IN') : outcome('DONE', true, 'ABSENT');
}

function byPunches({ kind }: WorkDay, shift: ShiftSpan | null, { open }: Work, spans: Span[], closed: boolean, until: number | null, now: Date): Outcome {
  // Also between two check-ins, such as for lunch.
  if (shift && now.getTime() < shift.to) return outcome('WORKING');
  if (open && !closed) {
    if (now.getTime() > until!) return outcome('NOT_COMPLETE', true);
    return outcome(shift ? 'NOT_CHECKED_OUT' : 'WORKING');
  }
  if (!spans.length) return outcome('NOT_COMPLETE', true);
  if (kind === 'OFF' || kind === 'HOLIDAY') return outcome('DONE', false, kind);
  if (!shift) return outcome('DONE', true);
  const [first, second] = halvesOf(spans, shift);
  return outcome('DONE', first === 'ABSENT' && second === 'ABSENT', first, second);
}

/**
 * The automatic end of the work, null when none counts, and whether HR still has to settle the end. A real check-out takes
 * the place of an automatic time, unless HR confirmed that time and did not accept the check-out afterwards. `lastIn` can be
 * one that was left out: it still says that the person was there.
 */
function closingOf(work: Work, punches: PlacedPunch[], shift: Span | null, { lastIn, until }: { lastIn: number | null; until: number | null }, confirmed: ConfirmedEnd | null, now: Date): { at: number | null; waits: boolean } {
  const out = work.open ? null : work.pairs.at(-1)?.out ?? null;
  const automatic = shift && lastIn !== null && lastIn < shift.to ? shift.to : null;
  const stillConfirmed = confirmed !== null && confirmed.time.getTime() === automatic;
  const cameAfter = ({ receivedAt }: PlacedPunch) => confirmed !== null && receivedAt > confirmed.at;
  if (!out) {
    if (automatic === null || now.getTime() <= until!) return { at: null, waits: false };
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

/** Whole minutes, as people see the times: every number can be worked out by hand from the day. */
const wholeMinute = (time: Date): number => Math.floor(time.getTime() / MINUTE) * MINUTE;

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

/** Work outside the shift is in neither half: it would hide one that was missed. */
function halvesOf(spans: Span[], shift: ShiftSpan): HalfResult[] {
  const middle = middleOf(shift);
  return [{ from: shift.from, to: middle }, { from: middle, to: shift.to }].map((half) => (minutesOf(spans, shift.rest, half) > 0 ? 'PRESENT' : 'ABSENT'));
}

/** Where the rest ends, or the middle of the working time. After a rest at the start or the end of the shift one half would hold no work. */
function middleOf({ from, to, rest }: ShiftSpan): number {
  if (rest && rest.from > from && rest.to < to) return rest.to;
  const [starts, ends] = [rest?.from === from ? rest.to : from, rest?.to === to ? rest.from : to];
  return (starts + ends) / 2;
}

/** After the grace minutes, and then from the start of the shift. The rest is not missed. */
function lateMinutesOf(shift: ShiftSpan, graceMinutes: number, checkIn: number): number {
  if ((checkIn - shift.from) / MINUTE <= graceMinutes) return 0;
  return minutesOf([{ from: shift.from, to: Math.min(checkIn, shift.to) }], shift.rest);
}

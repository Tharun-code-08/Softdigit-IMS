import type { HrHolidayKind, HrLeaveKind } from '@prisma/client';
import { toMinutes } from '../hr-setup/shift-times';
import { spansIn, type Day, type HalfResult } from './day-result';
import { NORMAL_DAY, type ExtraView, type SeenDay } from './extra-days';
import { newestOf } from './extra-time';
import { middleOf, shiftSpan, type ShiftSpan, type Span } from './punch-days';

/**
 * What the pay needs to know of one day. Worked out once, when the month is closed, and kept as it is; payroll reads this and
 * never check-ins or leave. No database here.
 */
export type PayDay = {
  date: string;
  /** From the joining day to the last working day. */
  employed: boolean;
  /** HOLIDAY also with a shift. Where somebody chose another day off for work on a holiday, the two days change places. */
  kind: 'SHIFT' | 'OFF' | 'HOLIDAY';
  /** Only on HOLIDAY; on the other day that of the holiday it stands for. */
  holidayKind: HrHolidayKind | null;
  /** Halves that are absent or unpaid leave. Only for counting days. */
  unpaidHalves: 0 | 1 | 2;
  /** Those of them that are absent, for somebody who was absent the whole month. */
  absentHalves: 0 | 1 | 2;
  /** The working minutes of the unpaid halves, less what was worked in them. */
  unpaidHalfMinutes: number;
  /** Permission above the limits. */
  overLimitMinutes: number;
  /** Late and early, only inside a half that is present. */
  missedMinutes: number;
  /** The shift without its rest. Without one that of the usual shift, and 8 hours without any. */
  dueMinutes: number;
  /** At least one half of paid leave. */
  leave: boolean;
  paidLeaveHalves: 0 | 1 | 2;
  leaveKind: HrLeaveKind | null;
  /** Approved, paid and used. */
  permissionMinutes: number;
  /** Worked, without extra time that HR confirmed and without work on a holiday that is paid double. */
  normalMinutes: number;
  /** Confirmed by HR. What a week adds stands on its Saturday. */
  extraMinutes: number;
  /** 2: worked on a paid holiday, for double pay. */
  holidayHalves: 0 | 2;
  /** The home shop of that day. */
  shopId: string | null;
};

export type PayFacts = {
  view: ExtraView;
  timeZone: string;
  shopId: string | null;
  /** The kind of the holiday on a day, for this person. */
  holidayKindOf: (date: string) => HrHolidayKind | null;
  leaveKindOf: (typeId: string) => HrLeaveKind | null;
  /** The minutes of the usual shift, for a day without one. */
  usualMinutes: number | null;
};

const MINUTE = 60_000;
type Pair = [first: number, second: number];
const minutesIn = ({ from, to }: Span, within: Span): number => Math.max(0, Math.min(to, within.to) - Math.max(from, within.from)) / MINUTE;
const isUnpaid = (half: HalfResult | null) => half === 'ABSENT' || half === 'UNPAID_LEAVE';
const count = (halves: readonly (HalfResult | null)[], is: (half: HalfResult | null) => boolean) => halves.filter(is).length as 0 | 1 | 2;

/** The working minutes of the two halves of a shift. */
function dueIn(shift: ShiftSpan | null): Pair {
  if (!shift) return [NORMAL_DAY / 2, NORMAL_DAY / 2];
  const middle = middleOf(shift);
  const due = (half: Span) => minutesIn(half, half) - (shift.rest ? minutesIn(shift.rest, half) : 0);
  return [due({ from: shift.from, to: middle }), due({ from: middle, to: shift.to })];
}

/** What was worked in each half, without the rest. */
function workedIn(day: Day, shift: ShiftSpan | null): Pair {
  if (!shift) return [0, 0];
  const middle = middleOf(shift);
  const of = (half: Span) => spansIn(day).reduce((sum, span) => {
    const inside = { from: Math.max(span.from, half.from), to: Math.min(span.to, half.to) };
    return inside.to <= inside.from ? sum : sum + minutesIn(inside, inside) - (shift.rest ? minutesIn(shift.rest, inside) : 0);
  }, 0);
  return [of({ from: shift.from, to: middle }), of({ from: middle, to: shift.to })];
}

const isByHand = (day: Day, half: 'first' | 'second') => day.corrected?.result?.[half] === 'PRESENT';

/** Late and early are measured over the whole shift. What lies in a half that is absent is no pay already, and a half that HR set to present has none missed. */
function missedMinutes(day: Day, [dueFirst, dueSecond]: Pair): number {
  const { first, second, lateMinutes, earlyMinutes } = day;
  const late = first === 'ABSENT' ? (second === 'PRESENT' ? Math.max(0, lateMinutes - dueFirst) : 0) : lateMinutes;
  const early = second === 'ABSENT' ? (first === 'PRESENT' ? Math.max(0, earlyMinutes - dueSecond) : 0) : earlyMinutes;
  return (isByHand(day, 'first') || (first === 'ABSENT' && isByHand(day, 'second')) ? 0 : late) + (isByHand(day, 'second') || (second === 'ABSENT' && isByHand(day, 'first')) ? 0 : early);
}

/** Present without a time that says so: no check-in is needed, or HR set it. Then the half counts with its working minutes, without the permission in it. */
function withoutTimes({ day }: SeenDay, due: Pair, worked: Pair): number {
  const present = [day.first, day.second].map((half, index) => (half === 'PRESENT' && worked[index] === 0 ? due[index] : 0));
  const all = present[0] + present[1];
  return Math.max(0, all - (all === due[0] + due[1] ? (day.permissionMinutes ?? 0) + (day.unpaidMinutes ?? 0) : 0));
}

export function payDayOf(date: string, { view, timeZone, shopId, holidayKindOf, leaveKindOf, usualMinutes }: PayFacts): PayDay {
  const seen = view.days.get(date)!;
  const { day, holiday } = seen;
  const shift = shiftSpan(day, timeZone);
  const [due, worked] = [dueIn(shift), workedIn(day, shift)];
  const choice = view.choices.get(date);
  /** The holiday this day is free for. */
  const standsFor = [...view.choices.values()].find(({ otherDay }) => otherDay === date);
  const kind = standsFor || (holiday !== null && choice?.choice !== 'OTHER_DAY') ? 'HOLIDAY' : day.kind === 'OFF' || day.kind === 'HOLIDAY' ? (choice ? 'SHIFT' : 'OFF') : 'SHIFT';
  const halves = kind === 'SHIFT' ? [day.first, day.second] : [];
  const isDouble = choice?.choice === 'DOUBLE_PAY' && seen.countsAsHoliday;
  const confirmed = (part: 'DAY' | 'WEEK') => {
    const line = newestOf(view.facts.confirmations, date, part);
    return line && !seen.isExempt ? line.minutes : 0;
  };
  const extraMinutes = confirmed('DAY') + confirmed('WEEK');
  const ofHoliday = isDouble ? Math.min(NORMAL_DAY, seen.worked) : 0;
  const leaves = [day.first === 'LEAVE' ? day.leave?.first : null, day.second === 'LEAVE' ? day.leave?.second : null].flatMap((one) => one ?? []);
  const unpaid = halves.map(isUnpaid);
  return {
    date, employed: day.kind !== 'NOT_WORKING', kind,
    holidayKind: kind === 'HOLIDAY' ? holidayKindOf(standsFor?.date ?? date) : null,
    unpaidHalves: count(halves, isUnpaid), absentHalves: count(halves, (half) => half === 'ABSENT'),
    unpaidHalfMinutes: unpaid.reduce((sum, isOf, index) => (isOf ? sum + Math.max(0, due[index] - worked[index]) : sum), 0),
    overLimitMinutes: day.unpaidMinutes ?? 0,
    missedMinutes: kind === 'SHIFT' ? missedMinutes(day, due) : 0,
    dueMinutes: shift ? due[0] + due[1] : (usualMinutes ?? NORMAL_DAY),
    leave: leaves.length > 0, paidLeaveHalves: leaves.length as 0 | 1 | 2, leaveKind: leaves[0] ? leaveKindOf(leaves[0].type.id) : null,
    permissionMinutes: day.permissionMinutes ?? 0,
    normalMinutes: seen.worked + (kind === 'SHIFT' ? withoutTimes(seen, due, worked) : 0) - extraMinutes - ofHoliday,
    extraMinutes, holidayHalves: isDouble ? 2 : 0, shopId,
  };
}

/** The minutes of a shift without its rest, from its times. */
export function shiftMinutes({ starts, ends, restFrom, restTo }: { starts: string; ends: string; restFrom: string | null; restTo: string | null }): number {
  const length = (from: string, to: string) => (toMinutes(to) - toMinutes(from) + 24 * 60) % (24 * 60) || 24 * 60;
  return length(starts, ends) - (restFrom && restTo ? length(restFrom, restTo) : 0);
}

/** What HR makes of a day after its month was paid: other halves, and everything of the day that hangs on them. */
export function changedPayDay(pay: PayDay, [first, second]: readonly [HalfResult, HalfResult], leaveKind: HrLeaveKind | null): PayDay {
  const halves = [first, second];
  const each = pay.dueMinutes / 2;
  const [unpaid, present, onLeave] = [count(halves, isUnpaid), count(halves, (half) => half === 'PRESENT'), count(halves, (half) => half === 'LEAVE')];
  return {
    ...pay, unpaidHalves: unpaid, absentHalves: count(halves, (half) => half === 'ABSENT'), unpaidHalfMinutes: unpaid * each, overLimitMinutes: 0, missedMinutes: 0,
    leave: onLeave > 0, paidLeaveHalves: onLeave, leaveKind: onLeave ? (leaveKind ?? pay.leaveKind) : null,
    normalMinutes: present === 2 ? Math.max(pay.normalMinutes, pay.dueMinutes - pay.permissionMinutes) : present * each, extraMinutes: present === 2 ? pay.extraMinutes : 0,
  };
}

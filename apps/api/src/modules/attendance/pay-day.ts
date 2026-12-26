import type { HrHolidayKind, HrLeaveKind } from '@prisma/client';
import { toMinutes } from '../hr-setup/shift-times';
import { spansIn, type Day, type HalfResult } from './day-result';
import { NORMAL_DAY, type ExtraView } from './extra-days';
import { confirmedNow } from './extra-time';
import { wholeMinute } from './punch';
import { middleOf, permissionSpans, shiftSpan, type ShiftSpan, type Span } from './punch-days';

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
  /** Those of `extraMinutes` that the week adds: they stand on its Saturday, whatever that day was. */
  weekMinutes: number;
  /** 2: worked on a paid holiday, for double pay. */
  holidayHalves: 0 | 2;
  /** The home shop of that day. */
  shopId: string | null;
  /** What the numbers above have of each half, so that a later change of one half leaves the other one as it was. */
  halves: [PayHalf, PayHalf];
};
/** Minutes. `due`: the working minutes of the half. */
export type PayHalf = { due: number; unpaid: number; overLimit: number; missed: number; permission: number; normal: number };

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
type Pair<T> = [first: T, second: T];
const both = <T>(of: (index: 0 | 1) => T): Pair<T> => [of(0), of(1)];
const sum = (minutes: readonly number[]): number => minutes.reduce((all, one) => all + one, 0);
const shared = (a: Span, b: Span): Span => ({ from: Math.max(a.from, b.from), to: Math.min(a.to, b.to) });
const isUnpaid = (half: HalfResult | null) => half === 'ABSENT' || half === 'UNPAID_LEAVE';
const count = (halves: readonly (HalfResult | null)[], is: (half: HalfResult | null) => boolean) => halves.filter(is).length as 0 | 1 | 2;

/** The minutes of a time that are no rest. */
function minutesOf(span: Span, rest: Span | null): number {
  const length = ({ from, to }: Span) => Math.max(0, to - from) / MINUTE;
  return length(span) - (rest && span.to > span.from ? length(shared(span, rest)) : 0);
}

const NOTHING = { due: 0, unpaid: 0, overLimit: 0, missed: 0, permission: 0, normal: 0, byWord: 0 };
/** `byWord`: the minutes of `normal` that no time shows. */
type Half = PayHalf & { byWord: number };

/**
 * Without a shift no time says which half was worked, so work fills the halves that are not taken and not leave, the first one first.
 * One that stays empty was not worked: only a day without any time counts by what HR says.
 */
function halvesWithoutShift(day: Day, worked: number, dueMinutes: number, isWorkingDay: boolean): Pair<Half> {
  let left = worked;
  const firstDue = Math.ceil(dueMinutes / 2);
  return both((index) => {
    const [result, byHand] = [[day.first, day.second][index], day.corrected?.result?.[index ? 'second' : 'first'] ?? null];
    const due = index ? dueMinutes - firstDue : firstDue;
    if (isUnpaid(result)) return { ...NOTHING, due, unpaid: isWorkingDay ? due : 0 };
    if (result === 'LEAVE') return { ...NOTHING, due };
    const normal = Math.min(left, due);
    left -= normal;
    const byWord = worked === 0 && result === 'PRESENT' && (byHand === 'PRESENT' || !isTimed(day)) ? due : 0;
    return { ...NOTHING, due, normal: normal + byWord, byWord };
  });
}
const isTimed = (day: Day) => day.way === 'PHONE' || !!day.corrected?.times;

/**
 * What each half of a day with a shift is for the pay. A half that is absent or unpaid is cut by what was not worked in it, and by
 * nothing else; late, early and permission count only in a half that is present.
 */
function halvesOf(day: Day, shift: ShiftSpan, timeZone: string): Pair<Half> {
  const middle = middleOf(shift);
  const [first, second]: Pair<Span> = [{ from: shift.from, to: middle }, { from: middle, to: shift.to }];
  const spans = spansIn(day);
  const allowed = permissionSpans(day, timeZone).map((one) => ({ ...one, left: one.paidMinutes }));
  const inside = (some: readonly Span[], within: Span) => sum(some.map((span) => minutesOf(shared(span, within), shift.rest)));
  // Measured as late and early are, but only as far as they lie in this half.
  const [workFrom, workTo] = [Date.parse(day.workFrom ?? ''), Date.parse(day.workTo ?? '')];
  const gaps: Span[] = [
    ...(day.lateMinutes > 0 && day.checkIn ? [{ from: workFrom, to: wholeMinute(new Date(day.checkIn)) }] : []),
    ...(day.earlyMinutes > 0 && spans.length ? [{ from: Math.max(workFrom, spans[spans.length - 1].to), to: workTo }] : []),
  ];
  return both((index) => {
    const [half, result, byHand] = [[first, second][index], [day.first, day.second][index], day.corrected?.result?.[index ? 'second' : 'first'] ?? null];
    const due = minutesOf(half, shift.rest);
    // Where HR says that nobody worked, the check-ins say nothing.
    const worked = isUnpaid(byHand) ? 0 : inside(spans, half);
    const nothing = { ...NOTHING, due, normal: worked };
    if (isUnpaid(result)) return { ...nothing, unpaid: Math.max(0, due - worked) };
    if (result !== 'PRESENT') return nothing;
    const away = allowed.map((one) => {
      const part = shared(one.span, half);
      const minutes = minutesOf(part, shift.rest) - inside(spans, part);
      const paid = Math.min(minutes, one.left);
      one.left -= paid;
      return { paid, over: minutes - paid };
    });
    const [permission, overLimit] = [sum(away.map(({ paid }) => paid)), sum(away.map(({ over }) => over))];
    // Present without a time that says so: no check-in is needed, or HR set it. A half that permission fills was not worked.
    const isByWord = worked === 0 && (byHand === 'PRESENT' || !isTimed(day));
    const missed = byHand === 'PRESENT' ? 0 : sum(gaps.map((gap) => minutesOf(shared(gap, half), shift.rest) - inside(allowed.map(({ span }) => shared(span, gap)), half)));
    const byWord = isByWord ? Math.max(0, due - permission - overLimit) : 0;
    return { ...nothing, overLimit, missed, permission, normal: worked + byWord, byWord };
  });
}

/** The numbers of the day that are sums of its halves. */
const totalsOf = (halves: Pair<PayHalf>) => ({
  unpaidHalfMinutes: sum(halves.map(({ unpaid }) => unpaid)), overLimitMinutes: sum(halves.map(({ overLimit }) => overLimit)),
  missedMinutes: sum(halves.map(({ missed }) => missed)), permissionMinutes: sum(halves.map(({ permission }) => permission)),
});

export function payDayOf(date: string, { view, timeZone, shopId, holidayKindOf, leaveKindOf, usualMinutes }: PayFacts): PayDay {
  const seen = view.days.get(date)!;
  const { day, holiday } = seen;
  const shift = shiftSpan(day, timeZone);
  const choice = view.choices.get(date);
  /** The holiday this day is free for. */
  const standsFor = [...view.choices.values()].find(({ otherDay }) => otherDay === date);
  const kind = standsFor || (holiday !== null && choice?.choice !== 'OTHER_DAY') ? 'HOLIDAY' : day.kind === 'OFF' || day.kind === 'HOLIDAY' ? (choice ? 'SHIFT' : 'OFF') : 'SHIFT';
  const halves = shift ? halvesOf(day, shift, timeZone) : halvesWithoutShift(day, seen.worked, usualMinutes ?? NORMAL_DAY, kind === 'SHIFT');
  const results = kind === 'SHIFT' ? [day.first, day.second] : [];
  const isDouble = choice?.choice === 'DOUBLE_PAY' && seen.countsAsHoliday;
  const weekMinutes = confirmedNow(view, date, 'WEEK')?.minutes ?? 0;
  const extraMinutes = weekMinutes + (confirmedNow(view, date, 'DAY')?.minutes ?? 0);
  const ofHoliday = isDouble ? Math.min(NORMAL_DAY, seen.worked) : 0;
  const leaves = [day.first === 'LEAVE' ? day.leave?.first : null, day.second === 'LEAVE' ? day.leave?.second : null].flatMap((one) => one ?? []);
  // Also work outside the shift, which is in neither half. Not where HR took a half: then only what is left of the shift counts.
  const isCut = isUnpaid(day.corrected?.result?.first ?? null) || isUnpaid(day.corrected?.result?.second ?? null);
  const worked = isCut && (shift || kind === 'SHIFT') ? sum(halves.map(({ normal }) => normal)) : seen.worked + (kind === 'SHIFT' ? sum(halves.map(({ byWord }) => byWord)) : 0);
  return {
    date, employed: day.kind !== 'NOT_WORKING', kind,
    holidayKind: kind === 'HOLIDAY' ? holidayKindOf(standsFor?.date ?? date) : null,
    unpaidHalves: count(results, isUnpaid), absentHalves: count(results, (half) => half === 'ABSENT'),
    ...totalsOf(halves),
    dueMinutes: shift && kind === 'SHIFT' ? halves[0].due + halves[1].due : (usualMinutes ?? NORMAL_DAY),
    leave: leaves.length > 0, paidLeaveHalves: leaves.length as 0 | 1 | 2, leaveKind: leaves[0] ? leaveKindOf(leaves[0].type.id) : null,
    normalMinutes: worked - extraMinutes - ofHoliday,
    extraMinutes, weekMinutes, holidayHalves: isDouble ? 2 : 0, shopId, halves: both((index) => { const { byWord: _, ...half } = halves[index]; return half; }),
  };
}

/** The minutes of a shift without its rest, from its times. */
export function shiftMinutes({ starts, ends, restFrom, restTo }: { starts: string; ends: string; restFrom: string | null; restTo: string | null }): number {
  const length = (from: string, to: string) => (toMinutes(to) - toMinutes(from) + 24 * 60) % (24 * 60) || 24 * 60;
  return length(starts, ends) - (restFrom && restTo ? length(restFrom, restTo) : 0);
}

/**
 * What HR makes of a day after its month was paid. `pay` and `was`: the copy, also when the day was changed before, so a half that goes
 * back has its own numbers again. Only a half with another result is another one for the pay: then it is all missed, or all worked.
 * Extra time of the day and what was worked outside the shift stay while no half is taken. What the week adds stays on its Saturday,
 * so the normal minutes of that day can be below 0: the sum is right.
 */
export function changedPayDay(pay: PayDay, was: readonly [HalfResult | null, HalfResult | null], results: readonly [HalfResult | null, HalfResult | null]): PayDay {
  const halves = both((index): PayHalf => {
    const { due } = pay.halves[index];
    if (results[index] === was[index]) return pay.halves[index];
    const other = { due, unpaid: 0, overLimit: 0, missed: 0, permission: 0, normal: 0 };
    return isUnpaid(results[index]) ? { ...other, unpaid: due } : { ...other, normal: due };
  });
  const isTaken = results.some((result, index) => isUnpaid(result) && !isUnpaid(was[index]));
  const normalOf = (some: Pair<PayHalf>) => sum(some.map(({ normal }) => normal));
  // What the day has beside its halves: work outside the shift, less the extra time in it.
  const beside = pay.normalMinutes + pay.extraMinutes - normalOf(pay.halves);
  const extraMinutes = isTaken ? pay.weekMinutes : pay.extraMinutes;
  return {
    ...pay, ...totalsOf(halves), halves, unpaidHalves: count(results, isUnpaid), absentHalves: count(results, (half) => half === 'ABSENT'),
    extraMinutes, normalMinutes: normalOf(halves) + (isTaken ? 0 : beside) - extraMinutes,
  };
}

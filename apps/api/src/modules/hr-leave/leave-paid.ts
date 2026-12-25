import type { HrLeaveKind } from '@prisma/client';
import { versionOn } from '../hr-setup/shift-times';
import { dayBefore, formatDay, parseDay } from '../payroll/pay-lines';
import type { Days } from './balance';
import type { LeaveHalf } from './leave-halves';
import type { LeaveStart, TypeFacts } from './leave-rules';
import { leaveYears } from './leave-year';

/** Which halves of a leave are paid. No database here. */
const HALF = 50;

/** Whatever is left: all of maternity leave is paid, and nothing of leave without pay. */
const ALWAYS: Partial<Record<HrLeaveKind, boolean>> = { MATERNITY: true, UNPAID: false };

/** The balance from a day until the next one, in hundredths. `limit`: on the first day of a leave year, how much came over into it at most. */
type Step = { day: string; balance: number; limit: number | null };

/** The balance on each day on which it changes, or on which a half lies: the same numbers as balanceOn, all at once. */
function stepsOf(entries: readonly Days[], type: TypeFacts, start: LeaveStart, halves: readonly LeaveHalf[]): Step[] {
  const changes = new Map<string, number>(halves.map(({ date }) => [date, 0]));
  for (const { day, days } of entries) changes.set(formatDay(day), (changes.get(formatDay(day)) ?? 0) + Math.round(days * 100));
  const days = [...changes.keys()].sort();
  const limits = new Map<string, number>();
  for (const { from } of leaveYears(parseDay(days[0]), parseDay(days.at(-1)!), start.yearStart)) {
    // The first leave year starts at zero, whatever stands before it.
    const limit = from <= start.from ? 0 : versionOn(type.versions, dayBefore(from))?.carryOver ?? Infinity;
    limits.set(formatDay(from), limit === Infinity ? limit : limit * 100);
  }
  let balance = 0;
  return [...new Set([...limits.keys(), ...days])].sort().map((day) => {
    const limit = limits.get(day) ?? null;
    balance = (limit === null ? balance : Math.min(balance, limit)) + (changes.get(day) ?? 0);
    return { day, balance, limit };
  });
}

/**
 * Whether each of these halves, in the order of time, can be paid: when no balance falls below zero because of it, on its day
 * or later. Of a leave year that is below zero already only that counts which it takes away. `entries`: until the last of
 * them, or the last half.
 */
export function payable(entries: readonly Days[], type: TypeFacts, start: LeaveStart, halves: readonly LeaveHalf[]): boolean[] {
  const always = ALWAYS[type.kind];
  if (always !== undefined || !halves.length) return halves.map(() => always ?? false);
  const steps = stepsOf(entries, type, start, halves);
  const placeOf = new Map(steps.map(({ day }, place) => [day, place]));
  return halves.map(({ date }) => {
    const after = without(steps, placeOf.get(date)!);
    if (!after) return false;
    after.forEach((balance, more) => { steps[placeOf.get(date)! + more].balance = balance; });
    return true;
  });
}

/** The balances from a step on with half a day less, as far as it changes them. Null: one of them would fall below zero. */
function without(steps: readonly Step[], first: number): number[] | null {
  const after: number[] = [];
  let less = HALF;
  for (let place = first; place < steps.length; place += 1) {
    const { balance, limit } = steps[place];
    // Into a new leave year goes only what the limit lets through.
    if (limit !== null && place > first) less = Math.min(steps[place - 1].balance, limit) - Math.min(steps[place - 1].balance - less, limit);
    if (!less) break;
    if (balance - less < 0) return null;
    after.push(balance - less);
  }
  return after;
}

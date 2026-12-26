import { middleOf, type ShiftSpan, type Span } from '../attendance/punch-days';

/** What a permission takes, and what of it is paid. No database here. */
const MINUTE = 60_000;

/** How long one can be paid, and how many a month. Whatever is above is unpaid. */
export type PermissionLimits = { longestMinutes: number; perMonth: number };
export type PermissionMinutes = { paidMinutes: number; unpaidMinutes: number; monthUsed: boolean };

/** The minutes of a time inside a shift that are no rest. */
export function lengthOf({ from, to }: Span, { rest }: Pick<ShiftSpan, 'rest'>): number {
  const inRest = rest ? Math.max(0, Math.min(to, rest.to) - Math.max(from, rest.from)) : 0;
  return (to - from - inRest) / MINUTE;
}

/** `used`: how many of the month there are already. */
export function paidOf(minutes: number, used: number, { longestMinutes, perMonth }: PermissionLimits): PermissionMinutes {
  if (used >= perMonth) return { paidMinutes: 0, unpaidMinutes: minutes, monthUsed: true };
  const paidMinutes = Math.min(minutes, longestMinutes);
  return { paidMinutes, unpaidMinutes: minutes - paidMinutes, monthUsed: false };
}

/** The half of the shift in which all of the time lies. Null: it lies in both, so half a day of leave cannot stand for it. */
export function halfWith({ from, to }: Span, shift: ShiftSpan): 'FIRST' | 'SECOND' | null {
  const middle = middleOf(shift);
  if (to <= middle) return 'FIRST';
  return from >= middle ? 'SECOND' : null;
}

/** An approved permission of a month. */
export type Counted = PermissionLimits & PermissionMinutes & { requestId: string; date: Date; fromMinute: number };
/**
 * Permissions that were unpaid only because the month was used up, and are paid now that another one of the month is gone: the
 * earliest first, up to its longest. One that is paid never becomes unpaid here.
 */
export function paidNow(ofMonth: readonly Counted[]): Counted[] {
  let used = ofMonth.filter(({ monthUsed }) => !monthUsed).length;
  const waiting = ofMonth.filter(({ monthUsed }) => monthUsed).sort((a, b) => a.date.getTime() - b.date.getTime() || a.fromMinute - b.fromMinute);
  return waiting.flatMap((one) => {
    if (used >= one.perMonth) return [];
    used += 1;
    return [{ ...one, ...paidOf(one.paidMinutes + one.unpaidMinutes, 0, one) }];
  });
}

/** Two times of a day that share a minute. */
export const isShared = (a: Span, b: Span): boolean => a.from < b.to && b.from < a.to;
/** The part of a shift that a leave of the day takes. */
export const spanOfHalf = (half: 'FIRST' | 'SECOND', shift: ShiftSpan): Span => (half === 'FIRST' ? { from: shift.from, to: middleOf(shift) } : { from: middleOf(shift), to: shift.to });

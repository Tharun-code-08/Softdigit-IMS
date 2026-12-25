import { neverCut } from '../attendance/corrections';
import type { RosterDay } from '../hr-setup/roster-day';
import { dayAfter, formatDay } from '../payroll/pay-lines';

/** What a leave asks for, and which halves of it count. No database here. */
export const LEAVE_PARTS = ['WHOLE', 'FIRST', 'SECOND'] as const;
export type LeavePart = (typeof LEAVE_PARTS)[number];
export const HALVES = ['FIRST', 'SECOND'] as const;

/** `part`: other than WHOLE only for a single day. `takenOut`: days in between on which they work after all. */
export type LeaveAsk = { from: Date; to: Date; part: LeavePart; takenOut: readonly string[] };
export type LeaveHalf = { date: string; half: (typeof HALVES)[number] };
export type NotCounted = { date: string; why: 'HOLIDAY' | 'OFF'; name: string | null };

/** In the order of these the halves are in the order of time. */
export const halfKey = ({ date, half }: LeaveHalf): string => `${date} ${half}`;

const halvesOf = (part: LeavePart) => HALVES.filter((half) => part === 'WHOLE' || part === half);

/** Every half from the first to the last day, but for the days taken out. */
export function askedHalves({ from, to, part, takenOut }: LeaveAsk): LeaveHalf[] {
  const halves: LeaveHalf[] = [];
  for (let day = from; day <= to; day = dayAfter(day)) {
    const date = formatDay(day);
    if (!takenOut.includes(date)) halves.push(...halvesOf(part).map((half) => ({ date, half })));
  }
  return halves;
}

/**
 * The first half that another leave asks for too. Those that do not count are compared as well: when a holiday between two
 * leaves goes, both would want that day.
 */
export function sharedHalf<Other extends LeaveAsk & { requestId: string }>(ask: LeaveAsk, others: readonly Other[]): { requestId: string; date: string } | null {
  const near = others.filter(({ from, to }) => from <= ask.to && to >= ask.from);
  const taken = new Map(near.flatMap((other) => askedHalves(other).map((half) => [halfKey(half), other.requestId])));
  for (const half of askedHalves(ask)) {
    const requestId = taken.get(halfKey(half));
    if (requestId !== undefined) return { requestId, date: half.date };
  }
  return null;
}

export type CountedHalves = {
  halves: LeaveHalf[];
  /** Days that cost no leave. */
  notCounted: NotCounted[];
  /** The first day on which the person does not work here. */
  notWorking: string | null;
};

/** `days`: the roster of the person, at least for the days that are asked for. */
export function countHalves(ask: LeaveAsk, days: readonly Pick<RosterDay, 'date' | 'kind' | 'holiday'>[]): CountedHalves {
  const roster = new Map(days.map((day) => [day.date, day]));
  const found: CountedHalves = { halves: [], notCounted: [], notWorking: null };
  for (const half of askedHalves(ask)) {
    const day = roster.get(half.date)!;
    const free = neverCut(day);
    if (day.kind === 'NOT_WORKING') found.notWorking ??= day.date;
    else if (!free) found.halves.push(half);
    else if (found.notCounted.at(-1)?.date !== day.date) found.notCounted.push({ date: day.date, why: free, name: day.holiday });
  }
  return found;
}

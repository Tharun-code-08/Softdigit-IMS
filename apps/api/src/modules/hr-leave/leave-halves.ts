import type { HrHalf, HrLeavePart } from '@prisma/client';
import { neverCut } from '../attendance/corrections';
import type { RosterDay } from '../hr-setup/roster-day';
import { dayAfter, formatDay } from '../payroll/pay-lines';

/** What a request for leave asks for, and what of it counts. No database here. Everything goes by half days. */
export type LeaveAsk = {
  from: Date;
  to: Date;
  /** FIRST and SECOND only for a single day. */
  part: HrLeavePart;
  /** Days that HR took out again. */
  takenOut: readonly string[];
};
export type LeaveHalf = { date: string; half: HrHalf };
export type NotCounted = { date: string; why: 'HOLIDAY' | 'OFF'; name: string | null };

/** Sorts by time. */
export const halfKey = ({ date, half }: LeaveHalf): string => `${date} ${half}`;
export const byHalf = (a: LeaveHalf, b: LeaveHalf): number => halfKey(a).localeCompare(halfKey(b));

const halvesOfDay = (date: string, part: HrLeavePart): LeaveHalf[] => (['FIRST', 'SECOND'] as const).filter((half) => part === 'WHOLE' || part === half).map((half) => ({ date, half }));

/** Of every day but those taken out, whether it counts or not. */
export function askedHalves({ from, to, part, takenOut }: LeaveAsk): LeaveHalf[] {
  const halves: LeaveHalf[] = [];
  for (let day = from; day <= to; day = dayAfter(day)) if (!takenOut.includes(formatDay(day))) halves.push(...halvesOfDay(formatDay(day), part));
  return halves;
}

/**
 * The first half that another leave asks for too. By what is asked, not by what counts: on a holiday neither leave counts, and
 * once the holiday goes both would want that day.
 */
export function sharedHalf(ask: LeaveAsk, others: readonly (LeaveAsk & { requestId: string })[]): { requestId: string; date: string } | null {
  const asked = new Set(askedHalves(ask).map(halfKey));
  const shared = others
    .filter(({ from, to }) => from <= ask.to && to >= ask.from)
    .flatMap((other) => askedHalves(other).filter((half) => asked.has(halfKey(half))).map(({ date }) => ({ requestId: other.requestId, date })));
  return shared.sort((a, b) => a.date.localeCompare(b.date))[0] ?? null;
}

/**
 * A day with a shift counts, and one for which nobody has planned a shift yet. A day off and a holiday cost nothing, also a
 * holiday with a shift. `days`: the roster of these days. `notWorking`: the first day on which the person does not work here.
 */
export function countHalves(ask: LeaveAsk, days: readonly RosterDay[]): { halves: LeaveHalf[]; notCounted: NotCounted[]; notWorking: string | null } {
  const byDate = new Map(days.map((day) => [day.date, day]));
  const asked = askedHalves(ask);
  const dates = [...new Set(asked.map(({ date }) => date))].map((date) => byDate.get(date)!);
  const free = (day: RosterDay) => neverCut(day);
  return {
    halves: asked.filter(({ date }) => byDate.get(date)!.kind !== 'NOT_WORKING' && !free(byDate.get(date)!)),
    notCounted: dates.flatMap((day) => {
      const why = free(day);
      return why ? [{ date: day.date, why, name: day.holiday }] : [];
    }),
    notWorking: dates.find(({ kind }) => kind === 'NOT_WORKING')?.date ?? null,
  };
}

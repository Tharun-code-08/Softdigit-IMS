/**
 * What people reached in a month, beside what they were to reach (#1173). Only arithmetic: who is in the lists, and over
 * which records they were counted, is decided before (`targets.service.ts`).
 */
export type Target = { wonValue: number | null; dealsWon: number | null; newLeads: number | null; calls: number | null; callsADay: number | null };
export type Reached = { wonValue: number; dealsWon: number; newLeads: number; calls: number; callsToday: number; /** Open deals of the month, each times the chance of its stage. */ open: number };
export type Line = { userId: string; reached: Reached; target: Target };
type Against = { now: number; target: number | null };
export type Figures = { wonValue: Against; dealsWon: Against; newLeads: Against; calls: Against; callsToday: Against; /** Won, and what the open deals of the month may bring. */ forecast: number };

export const NO_TARGET: Target = { wonValue: null, dealsWon: null, newLeads: null, calls: null, callsADay: null };
export const NOTHING: Reached = { wonValue: 0, dealsWon: 0, newLeads: 0, calls: 0, callsToday: 0, open: 0 };

/** In hundredths, so that money adds up exactly. */
const plus = (a: number, b: number) => (Math.round(a * 100) + Math.round(b * 100)) / 100;
/** Of nobody with a target the sum is none, which is not zero. */
const both = (a: number | null, b: number | null) => (a === null ? b : b === null ? a : plus(a, b));

export const addReached = (a: Reached, b: Partial<Reached>): Reached => {
  const sum = { ...a };
  for (const key of Object.keys(b) as (keyof Reached)[]) sum[key] = plus(a[key], b[key] ?? 0);
  return sum;
};
export const addTarget = (a: Target, b: Target): Target => ({
  wonValue: both(a.wonValue, b.wonValue), dealsWon: both(a.dealsWon, b.dealsWon), newLeads: both(a.newLeads, b.newLeads), calls: both(a.calls, b.calls), callsADay: both(a.callsADay, b.callsADay),
});

export function figures({ reached, target }: Pick<Line, 'reached' | 'target'>): Figures {
  return {
    wonValue: { now: reached.wonValue, target: target.wonValue }, dealsWon: { now: reached.dealsWon, target: target.dealsWon }, newLeads: { now: reached.newLeads, target: target.newLeads },
    calls: { now: reached.calls, target: target.calls }, callsToday: { now: reached.callsToday, target: target.callsADay }, forecast: plus(reached.wonValue, reached.open),
  };
}

/** Several lines as one: a team's target is the sum of its people. */
export const together = (lines: Line[]): Figures => figures(lines.reduce<Pick<Line, 'reached' | 'target'>>((sum, one) => ({ reached: addReached(sum.reached, one.reached), target: addTarget(sum.target, one.target) }), { reached: NOTHING, target: NO_TARGET }));

/** The first day of the month `by` months after the one of this day or month (`yyyy-mm` or `yyyy-mm-dd`). */
export const firstOf = (of: string, by = 0): string => new Date(Date.UTC(Number(of.slice(0, 4)), Number(of.slice(5, 7)) - 1 + by, 1)).toISOString().slice(0, 10);

/**
 * By which expected dates an open deal counts for the months `from` to `to`, as first days. What is late counts for the
 * month that is running; a month that is over expects nothing any more. Null: none counts.
 */
export function expectedWithin(from: string, to: string, today: string): { gte?: Date; lt: Date } | null {
  const running = firstOf(today);
  if (firstOf(to) < running) return null;
  return { ...(firstOf(from) > running ? { gte: new Date(firstOf(from)) } : {}), lt: new Date(firstOf(to, 1)) };
}

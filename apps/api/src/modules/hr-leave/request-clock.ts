import type { WaitsFor } from './request-turn';

/** What happens with a request that nobody answers. No database here. Nothing is approved or refused by itself. */

/** After so many days: remind, give it to HR, tell the Owner. Each one is larger than the one before. */
export type UnansweredDays = { remind: number; toHr: number; tellOwner: number };

export type Unanswered = {
  waitsFor: WaitsFor['as'];
  /** When it was sent, or when the manager said yes and HR came next. Another one who gets it for any other reason does not start the time again. */
  waitingSince: Date;
  /** The next three hold for this time, and are empty again when it starts anew. */
  remindedAt: Date | null;
  /** Taken from a manager who did not answer. Not when the manager changed. */
  movedAt: Date | null;
  ownerToldAt: Date | null;
  /** As the company had chosen them when the request came. */
  days: UnansweredDays;
};

/** TELL_OWNER is one more reminder where the Owner has the request already. */
export type DueStep = 'REMIND' | 'MOVE' | 'TELL_OWNER';

const DAY = 24 * 60 * 60_000;

/** In the order in which they are done. A day is 24 hours. A reminder that a later step has overtaken is left out. */
export function dueSteps({ waitsFor, waitingSince, remindedAt, movedAt, ownerToldAt, days }: Unanswered, now: Date): DueStep[] {
  const isPast = (after: number) => now.getTime() - waitingSince.getTime() >= after * DAY;
  const later: DueStep[] = [];
  if (waitsFor === 'MANAGER' && isPast(days.toHr)) later.push('MOVE');
  if (!ownerToldAt && isPast(days.tellOwner)) later.push('TELL_OWNER');
  if (later.length || remindedAt || movedAt || ownerToldAt) return later;
  return isPast(days.remind) ? ['REMIND'] : [];
}

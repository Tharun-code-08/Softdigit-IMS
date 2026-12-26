import type { HrOwnerAlertKind } from '@prisma/client';
import { businessDate, instantIn } from '../../common/utils/business-date';

export const MINUTE = 60_000;
export const DAY = 24 * 60 * MINUTE;

/** Pay is typed part by part, and people are added one after the other. It is told when the person stopped for this long, or when the first change is this old. */
const PAUSE = 10 * MINUTE;
const WAITS_AT_MOST = 60 * MINUTE;

/** The emails about pay and staff go out once a day, at 18:00. */
const EVENING = 18 * 60;

/** The last 18:00 that has passed on the clocks of the company. */
export function lastEvening(now: Date, timeZone: string): Date {
  const eveningOf = (instant: Date) => instantIn(businessDate(instant, timeZone).toISOString().slice(0, 10), EVENING, timeZone);
  const today = eveningOf(now);
  // From the evening back, not from now: on the day the clocks change, 24 hours before midnight can be two days ago.
  return today <= now ? today : eveningOf(new Date(today.getTime() - DAY));
}

/**
 * Whether changes of one kind by one person, oldest first, are told now. Bank details and what waits for a yes at once; the rest when it seems complete,
 * and at the latest in the evening, before the email about it.
 */
export function isDue(changes: { kind: HrOwnerAlertKind; at: Date; asks?: boolean }[], now: Date, evening: Date): boolean {
  const [first, last] = [changes[0], changes[changes.length - 1]];
  if (first.kind === 'BANK' || first.asks) return true;
  return now.getTime() - last.at.getTime() >= PAUSE || now.getTime() - first.at.getTime() >= WAITS_AT_MOST || first.at < evening;
}

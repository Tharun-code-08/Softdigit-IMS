import { businessDate, instantIn } from './business-date';

/** Minutes after midnight by the clocks of the company. In between a phone rings only for what is urgent. */
const NIGHT_BEGINS = 21 * 60;
export const NIGHT_ENDS = 7 * 60;

const DAY = 24 * 60 * 60_000;
const at = (day: Date, minutes: number, timeZone: string) => instantIn(day.toISOString().slice(0, 10), minutes, timeZone);

export function isNight(now: Date, timeZone: string): boolean {
  const today = businessDate(now, timeZone);
  return now < at(today, NIGHT_ENDS, timeZone) || now >= at(today, NIGHT_BEGINS, timeZone);
}

/** The next time the clocks of the company show it, always after now. */
export function nextAt(minutes: number, now: Date, timeZone: string): Date {
  const today = businessDate(now, timeZone);
  const next = at(today, minutes, timeZone);
  return next > now ? next : at(new Date(today.getTime() + DAY), minutes, timeZone);
}

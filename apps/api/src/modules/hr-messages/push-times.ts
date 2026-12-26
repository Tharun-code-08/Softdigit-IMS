import { businessDate, instantIn } from '../../common/utils/business-date';
import { addDays } from '../attendance/person-days';
import { formatDay } from '../payroll/pay-lines';

const MINUTE = 60_000;
/** Minutes after midnight by the clocks of the company. In between a phone hears only of the own request, the own shift and the login. */
const NIGHT_BEGINS = 21 * 60;
export const NIGHT_ENDS = 7 * 60;

/** What is older stands only in the list, for example after the server was down. */
export const TOLD_WITHIN = 48 * 60 * MINUTE;
/** When Firebase or the server had a problem. */
export const TRY_AGAIN_AFTER = 5 * MINUTE;
/** A change can be written a little later than the time it carries. */
export const LATE_LINES = MINUTE;

const at = (day: Date, minutes: number, timeZone: string) => instantIn(formatDay(day), minutes, timeZone);

export function isNight(now: Date, timeZone: string): boolean {
  const today = businessDate(now, timeZone);
  return now < at(today, NIGHT_ENDS, timeZone) || now >= at(today, NIGHT_BEGINS, timeZone);
}

/** The next time the clocks of the company show it, always after now. */
export function nextAt(minutes: number, now: Date, timeZone: string): Date {
  const today = businessDate(now, timeZone);
  const next = at(today, minutes, timeZone);
  return next > now ? next : at(addDays(today, 1), minutes, timeZone);
}

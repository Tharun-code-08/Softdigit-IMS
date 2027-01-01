import { calendarDateIn, instantIn, toDateOnly } from '../../../common/utils/business-date';
import type { WorkingHours } from '../automations/automation.schema';

const DAY = 86_400_000;
const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/** What a booking page gives away: the working hours of the company, cut by the page's own rules. */
export type BookingRule = { hours: WorkingHours; timeZone: string; minutes: number; gapMinutes: number; noticeHours: number; daysAhead: number };
export type Taken = { from: Date; to: Date };

/** The days a customer may choose from, as YYYY-MM-DD: working days only, and no holiday. */
export function bookingDays({ hours, timeZone, daysAhead }: BookingRule, now: Date): string[] {
  const today = toDateOnly(calendarDateIn(now, timeZone)).getTime();
  return Array.from({ length: daysAhead + 1 }, (_, i) => new Date(today + i * DAY))
    .filter((date) => hours.days.includes(date.getUTCDay()) && !hours.holidays.includes(date.toISOString().slice(0, 10)))
    .map((date) => date.toISOString().slice(0, 10));
}

/** When the first and the last day end and begin: what has to be known of other meetings. */
export const bookingSpan = (rule: BookingRule, now: Date): Taken => ({ from: new Date(now.getTime() - DAY), to: new Date(now.getTime() + (rule.daysAhead + 2) * DAY) });

/**
 * The free times of one day. They begin with the working day and come every half hour, or as often as a shorter meeting
 * takes, so that the page shows even times whatever else is planned.
 */
export function freeTimes(day: string, rule: BookingRule, taken: Taken[], now: Date): Date[] {
  if (!bookingDays(rule, now).includes(day)) return [];
  const length = rule.minutes * 60_000;
  const gap = rule.gapMinutes * 60_000;
  const opens = minutesOf(rule.hours.from);
  const closes = instantIn(day, minutesOf(rule.hours.to), rule.timeZone).getTime();
  const earliest = now.getTime() + rule.noticeHours * 3_600_000;
  const free: Date[] = [];
  for (let minutes = opens; ; minutes += Math.min(rule.minutes, 30)) {
    const start = instantIn(day, minutes, rule.timeZone);
    const [from, to] = [start.getTime(), start.getTime() + length];
    if (to > closes) return free;
    if (from >= earliest && from > now.getTime() && !taken.some((one) => one.from.getTime() - gap < to && one.to.getTime() + gap > from)) free.push(start);
  }
}

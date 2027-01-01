import { DEFAULT_TIME_ZONE, calendarDateIn, instantIn, toDateOnly } from '../../../common/utils/business-date';
import type { WorkingHours } from './automation.schema';

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

/**
 * The moment at which the company has worked for so many minutes, counted from `at`. Evenings, days off and holidays do
 * not count: nine hours from the middle of a day end in the middle of the next one.
 */
export function afterWorkingMinutes(at: Date, minutes: number, hours: WorkingHours, timeZone: string = DEFAULT_TIME_ZONE): Date {
  let [from, left] = [nextWorkingMoment(at, hours, timeZone), minutes * 60_000];
  // 720 hours are at most two years of short weeks; the end is only there so that nothing can turn for ever.
  for (let days = 0; days < 2_000; days++) {
    const day = toDateOnly(calendarDateIn(from, timeZone)).toISOString().slice(0, 10);
    const closes = instantIn(day, minutesOf(hours.to), timeZone);
    const room = closes.getTime() - from.getTime();
    if (left <= room) return new Date(from.getTime() + left);
    if (room > 0) left -= room;
    from = nextWorkingMoment(closes, hours, timeZone);
  }
  return from;
}

/** This moment if the company is at work then, else the next time it starts. */
export function nextWorkingMoment(at: Date, hours: WorkingHours, timeZone: string = DEFAULT_TIME_ZONE): Date {
  const first = toDateOnly(calendarDateIn(at, timeZone)).getTime();
  // Holidays can follow each other; 130 days covers any list of them.
  for (let ahead = 0; ahead < 130; ahead++) {
    const date = new Date(first + ahead * 86_400_000);
    const day = date.toISOString().slice(0, 10);
    if (!hours.days.includes(date.getUTCDay()) || hours.holidays.includes(day)) continue;
    const opens = instantIn(day, minutesOf(hours.from), timeZone);
    const closes = instantIn(day, minutesOf(hours.to), timeZone);
    if (at < opens) return opens;
    if (at < closes) return at;
  }
  return at;
}

import { DEFAULT_TIME_ZONE, calendarDateIn, instantIn, toDateOnly } from '../../../common/utils/business-date';
import type { WorkingHours } from './automation.schema';

const minutesOf = (clock: string) => Number(clock.slice(0, 2)) * 60 + Number(clock.slice(3));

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

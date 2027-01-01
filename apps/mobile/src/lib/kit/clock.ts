import { addDays, formatDate, formatRange, minutesOf } from '@/lib/kit/dates';

/**
 * Times as the clocks of the company show them, never those of this phone, which can be set to another country. The
 * website's features/hr/attendance/clock.
 */
const INDIA = 'Asia/Kolkata';

/** One for each zone: making one is slow, and a list shows hundreds of times. */
const formats = new Map<string, Intl.DateTimeFormat>();
function formatIn(timeZone: string): Intl.DateTimeFormat {
  const known = formats.get(timeZone);
  if (known) return known;
  const made = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  formats.set(timeZone, made);
  return made;
}

let zone = INDIA;

/** From the settings of the company (hooks/use-company-clock). A zone that this phone does not know leaves it at India's. */
export function setCompanyZone(next: string | null | undefined): string {
  zone = INDIA;
  try {
    if (next && formatIn(next)) zone = next;
  } catch {
    // An older phone may not have a zone with a new name.
  }
  return zone;
}

/** An instant as the clocks of the company show it. */
export function clockOf(instant: string | Date): { date: string; time: string } {
  const parts = formatIn(zone).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)?.value ?? '';
  // Some phones write midnight as 24:00 of the same day.
  const hour = part('hour') === '24' ? '00' : part('hour');
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${hour}:${part('minute')}` };
}

/** The day it is in the company, as YYYY-MM-DD. */
export const companyToday = (now: Date = new Date()) => clockOf(now).date;

/** "18:05", and "06:05, 24 Dec" when it is not on `date`, such as the end of a night shift. */
export function timeOn(date: string, instant: string): string {
  const clock = clockOf(instant);
  return clock.date === date ? clock.time : `${clock.time}, ${formatRange(clock.date, clock.date)}`;
}

/** "24 Dec 2026, 09:12" */
export function stampText(instant: string): string {
  const { date, time } = clockOf(instant);
  return `${formatDate(date)}, ${time}`;
}

/** Minutes from the start of `date` to the instant, more than a day's when it is on the next day. */
export function minutesInto(date: string, instant: string): number {
  const clock = clockOf(instant);
  return (Date.parse(clock.date) - Date.parse(date)) / 60_000 + minutesOf(clock.time);
}

/** A day as YYYY-MM-DD that there is. */
export const isRealDay = (day: string) => /^20\d\d-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) && addDays(day, 0) === day;

/** The day in an address, also one still to come. Anything that is no day gives today. */
export const anyDayIn = (address: string | undefined, today: string) => (address && isRealDay(address) ? address : today);
/** The same for a link to a day that has come. */
export const dayIn = (address: string | undefined, today: string) => (address && address <= today ? anyDayIn(address, today) : today);

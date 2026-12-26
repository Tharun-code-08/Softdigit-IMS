import { getRegionalFormat } from '@/lib/regional-format';
import { addDays, formatDate, formatRange, minutesOf } from '../data/dates';

/** One for each zone: making one is slow, and a month shows thousands of times. */
const formats = new Map<string | undefined, Intl.DateTimeFormat>();
function formatIn(timeZone: string | undefined) {
  const known = formats.get(timeZone);
  if (known) return known;
  const made = new Intl.DateTimeFormat('en-GB', { timeZone, hourCycle: 'h23', year: 'numeric', month: '2-digit', day: '2-digit', hour: '2-digit', minute: '2-digit' });
  formats.set(timeZone, made);
  return made;
}

/** An instant as the clocks of the company show it. */
function clockOf(instant: string): { date: string; time: string } {
  const parts = formatIn(getRegionalFormat().timeZone).formatToParts(new Date(instant));
  const part = (type: Intl.DateTimeFormatPartTypes) => parts.find((one) => one.type === type)!.value;
  return { date: `${part('year')}-${part('month')}-${part('day')}`, time: `${part('hour')}:${part('minute')}` };
}

/** "18:05", and "06:05, 24 Dec" when it is not on `date`, such as the end of a night shift. */
export function timeOn(date: string, instant: string) {
  const clock = clockOf(instant);
  return clock.date === date ? clock.time : `${clock.time}, ${formatRange(clock.date, clock.date)}`;
}

/** "24 Dec 2026, 09:12" */
export function stampText(instant: string) {
  const { date, time } = clockOf(instant);
  return `${formatDate(date)}, ${time}`;
}

/** Minutes from the start of `date` to the instant, more than a day's when it is on the next day. */
export function minutesInto(date: string, instant: string) {
  const clock = clockOf(instant);
  return (Date.parse(clock.date) - Date.parse(date)) / 60_000 + minutesOf(clock.time);
}

const isReal = (day: string) => /^20\d\d-\d\d-\d\d$/.test(day) && !Number.isNaN(Date.parse(day)) && addDays(day, 0) === day;

/** The day in the address, also one still to come. Anything that is no day gives today. */
export const anyDayIn = (address: string, today: string) => (isReal(address) ? address : today);
export const anyMonthIn = (address: string, today: string) => (isReal(`${address}-01`) ? address : today.slice(0, 7));
/** The same for a page that ends with today. */
export const dayIn = (address: string, today: string) => (address <= today ? anyDayIn(address, today) : today);
export const monthIn = (address: string, today: string) => (address <= today.slice(0, 7) ? anyMonthIn(address, today) : today.slice(0, 7));

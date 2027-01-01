import { localDateString } from '@/lib/local-date';
import { getRegionalFormat } from '@/lib/regional-format';

/**
 * Days and times as the person at the screen reads them: in their own time zone, whatever the workspace is set to.
 * A plain day (`neededBy`) has no time zone and is never turned into a moment.
 */
export type DayTime = { day: string; time: string };
export const NOT_PLANNED: DayTime = { day: '', time: '' };

const two = (value: number) => String(value).padStart(2, '0');
const write = (date: Date, options: Intl.DateTimeFormatOptions) => new Intl.DateTimeFormat(getRegionalFormat().locale, options).format(date);

/** `YYYY-MM-DD`, some days from today. */
export function dayFromToday(days: number, now = new Date()): string {
  return localDateString(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));
}

/** What was typed, as the moment the server keeps. Null while a part is missing. */
export function toMoment({ day, time }: DayTime): string | null {
  if (!day || !time) return null;
  const moment = new Date(`${day}T${time}`);
  return Number.isNaN(moment.getTime()) ? null : moment.toISOString();
}

export function fromMoment(iso: string): DayTime {
  const date = new Date(iso);
  return { day: localDateString(date), time: `${two(date.getHours())}:${two(date.getMinutes())}` };
}

/** A sensible time for a day: 4 pm today, or the next full hour when that is over; 10 am on another day. */
export function plannedFor(day: string, now = new Date()): DayTime {
  if (day !== dayFromToday(0, now)) return { day, time: '10:00' };
  if (now.getHours() < 16) return { day, time: '16:00' };
  return { day, time: now.getHours() < 23 ? `${two(now.getHours() + 1)}:00` : '23:59' };
}

export const timeText = (iso: string) => write(new Date(iso), { hour: 'numeric', minute: '2-digit' });

/** "Today", "Yesterday", "Tomorrow" or "31 Dec", with the year when it is another one. */
export function dayText(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const day = localDateString(date);
  const near = ([[0, 'Today'], [-1, 'Yesterday'], [1, 'Tomorrow']] as const).find(([days]) => day === dayFromToday(days, now));
  if (near) return near[1];
  return write(date, { day: 'numeric', month: 'short', ...(date.getFullYear() === now.getFullYear() ? {} : { year: 'numeric' }) });
}

/** "Today, 4:00 pm" */
export const whenText = (iso: string, now = new Date()) => `${dayText(iso, now)}, ${timeText(iso)}`;

/** Planned for a day that is over, as the Overdue list counts it. */
export const isOverdue = (iso: string, now = new Date()) => localDateString(new Date(iso)) < dayFromToday(0, now);

/** A plain day: "15 Jan 2027". */
export function plainDayText(day: string): string {
  const [year, month, date] = day.split('-').map(Number);
  return write(new Date(year, month - 1, date), { day: 'numeric', month: 'short', year: 'numeric' });
}

/** A birthday: "25 December", with the year when it is known. */
export function birthdayWords(birthday: string): string {
  const [day, month, year] = birthday.split('-').reverse().map(Number);
  return write(new Date(year ?? 2000, month! - 1, day), { day: 'numeric', month: 'long', ...(year ? { year: 'numeric' } : {}) });
}

/** "Tuesday, 29 December" */
export const longToday = (now = new Date()) => write(now, { weekday: 'long', day: 'numeric', month: 'long' });

/** "10 minutes ago", "3 hours ago", then the day. */
export function agoText(iso: string, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 12) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return whenText(iso, now);
}

/** What is wrong with a planned follow-up, or null. */
export function followUpProblem(planned: DayTime, now = new Date()): string | null {
  if (!planned.day && !planned.time) return null;
  const moment = toMoment(planned);
  if (!moment) return planned.day ? 'Choose a time for the follow-up' : 'Choose a date for the follow-up';
  return new Date(moment) <= now ? 'Choose a follow-up time that is still to come' : null;
}

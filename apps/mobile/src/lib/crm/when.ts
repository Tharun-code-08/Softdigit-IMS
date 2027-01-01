/**
 * Days and times of the CRM as the person holding the phone reads them: by the clock of the phone. The same words as on the
 * website (features/crm/when.ts). A plain day (`neededBy`) has no time and is never turned into a moment.
 */
export type DayTime = { day: string; time: string };
export const NOT_PLANNED: DayTime = { day: '', time: '' };

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const WEEKDAYS = ['Sunday', 'Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday'];
const two = (value: number) => String(value).padStart(2, '0');
const dayOf = (date: Date) => `${date.getFullYear()}-${two(date.getMonth() + 1)}-${two(date.getDate())}`;

/** `YYYY-MM-DD`, some days from today. */
export const dayFromToday = (days: number, now = new Date()): string => dayOf(new Date(now.getFullYear(), now.getMonth(), now.getDate() + days));

/** What was chosen, as the moment the server keeps. Null while a part is missing. */
export function toMoment({ day, time }: DayTime): string | null {
  const [year, month, date] = day.split('-').map(Number);
  const [hours, minutes] = time.split(':').map(Number);
  if (!day || !time) return null;
  const moment = new Date(year, month - 1, date, hours, minutes);
  return Number.isNaN(moment.getTime()) ? null : moment.toISOString();
}

export function fromMoment(iso: string): DayTime {
  const date = new Date(iso);
  return { day: dayOf(date), time: `${two(date.getHours())}:${two(date.getMinutes())}` };
}

/** A sensible time for a day: 4 pm today, or the next full hour when that is over; 10 am on another day. */
export function plannedFor(day: string, now = new Date()): DayTime {
  if (day !== dayFromToday(0, now)) return { day, time: '10:00' };
  if (now.getHours() < 16) return { day, time: '16:00' };
  return { day, time: now.getHours() < 23 ? `${two(now.getHours() + 1)}:00` : '23:59' };
}

export function timeText(iso: string): string {
  const date = new Date(iso);
  const hours = date.getHours();
  return `${hours % 12 || 12}:${two(date.getMinutes())} ${hours < 12 ? 'am' : 'pm'}`;
}

const written = (date: Date, now: Date) => `${date.getDate()} ${MONTHS[date.getMonth()]}${date.getFullYear() === now.getFullYear() ? '' : ` ${date.getFullYear()}`}`;

/** "Today", "Yesterday", "Tomorrow" or "31 Dec", with the year when it is another one. */
export function dayText(iso: string, now = new Date()): string {
  const date = new Date(iso);
  const day = dayOf(date);
  if (day === dayFromToday(0, now)) return 'Today';
  if (day === dayFromToday(-1, now)) return 'Yesterday';
  if (day === dayFromToday(1, now)) return 'Tomorrow';
  return written(date, now);
}

/** "Today, 4:00 pm" */
export const whenText = (iso: string, now = new Date()) => `${dayText(iso, now)}, ${timeText(iso)}`;

/** Planned for a day that is over, as the Overdue list counts it. */
export const isOverdue = (iso: string, now = new Date()) => dayOf(new Date(iso)) < dayFromToday(0, now);

/** A plain day: "15 Jan 2027". */
export function plainDayText(day: string): string {
  const [year, month, date] = day.slice(0, 10).split('-').map(Number);
  return MONTHS[month - 1] ? `${date} ${MONTHS[month - 1]} ${year}` : day;
}

/** "Saturday, 2 Jan" */
export const longToday = (now = new Date()) => `${WEEKDAYS[now.getDay()]}, ${now.getDate()} ${MONTHS[now.getMonth()]}`;

/** "10 minutes ago", "3 hours ago", then the day. */
export function agoText(iso: string, now = new Date()): string {
  const minutes = Math.floor((now.getTime() - new Date(iso).getTime()) / 60_000);
  if (minutes < 1) return 'just now';
  if (minutes < 60) return `${minutes} ${minutes === 1 ? 'minute' : 'minutes'} ago`;
  const hours = Math.floor(minutes / 60);
  if (hours < 12) return `${hours} ${hours === 1 ? 'hour' : 'hours'} ago`;
  return whenText(iso, now);
}

/** What is wrong with a time that is planned, or null. `needed`: it cannot be left out. */
export function planProblem(planned: DayTime, { needed = false, now = new Date() }: { needed?: boolean; now?: Date } = {}): string | null {
  if (!planned.day && !planned.time) return needed ? 'Choose a date and a time' : null;
  const moment = toMoment(planned);
  if (!moment) return planned.day ? 'Choose a time' : 'Choose a date';
  return new Date(moment) <= now ? 'Choose a time that is still to come' : null;
}

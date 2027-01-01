import type { CrmTaskRepeat } from '@prisma/client';
import { calendarDateIn, instantIn, startOfDayIn, toDateOnly } from '../../../common/utils/business-date';

const DAY = 86_400_000;
const text = (date: Date) => date.toISOString().slice(0, 10);

/** The day of the month a task falls on, where the company is. */
export const dayOfMonth = (at: Date, timeZone: string): number => calendarDateIn(at, timeZone).day;

/**
 * When a repeating task is due next: at the same time of day, and after `now`, so one that was forgotten for a week
 * does not come back a week late. `monthDay` is the day it was planned for: one of the 31st is done on the last day of
 * a shorter month and goes back to the 31st.
 */
export function nextDue(dueAt: Date, repeat: Exclude<CrmTaskRepeat, 'NONE'>, monthDay: number | null, timeZone: string, now: Date): Date {
  const first = toDateOnly(calendarDateIn(dueAt, timeZone));
  const ofDay = dueAt.getTime() - startOfDayIn(text(first), timeZone).getTime();
  const on = (day: Date) => new Date(instantIn(text(day), Math.floor(ofDay / 60_000), timeZone).getTime() + (ofDay % 60_000));
  const nth = (n: number): Date => {
    if (repeat === 'DAILY') return new Date(first.getTime() + n * DAY);
    if (repeat === 'WEEKLY') return new Date(first.getTime() + n * 7 * DAY);
    const [year, month] = [first.getUTCFullYear(), first.getUTCMonth() + n];
    return new Date(Date.UTC(year, month, Math.min(monthDay ?? first.getUTCDate(), new Date(Date.UTC(year, month + 1, 0)).getUTCDate())));
  };
  const every = { DAILY: 1, WEEKLY: 7, MONTHLY: 31 }[repeat] * DAY;
  // Close to now first, then step by step.
  let n = Math.max(1, Math.floor((now.getTime() - dueAt.getTime()) / every));
  let next = on(nth(n));
  while (next <= now) next = on(nth((n += 1)));
  return next;
}

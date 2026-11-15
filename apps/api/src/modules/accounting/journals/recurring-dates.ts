import { RecurringFrequency } from '@prisma/client';

export type Schedule = { frequency: RecurringFrequency; startDate: Date; endDate?: Date | null; repeatOnLastDay?: boolean };

const DAY_MS = 86_400_000;
/** Months between dates of a month-based frequency. */
const STEP_MONTHS: Partial<Record<RecurringFrequency, number>> = { MONTHLY: 1, QUARTERLY: 3, HALF_YEARLY: 6, YEARLY: 12 };
/** At most this many dates are made for one schedule in one run (a safety net for a long-missed daily schedule). */
export const MAX_DATES_PER_RUN = 400;

const lastDayOf = (year: number, month0: number) => new Date(Date.UTC(year, month0 + 1, 0)).getUTCDate();
const addDays = (date: Date, days: number) => new Date(date.getTime() + days * DAY_MS);

/**
 * The n-th date of a schedule (0 = the first). Monthly, quarterly, half-yearly and yearly dates keep the start date's
 * day of the month, or the month's last day when that is shorter (31 January → 28 or 29 February), or always the last
 * day when the schedule says so.
 */
export function occurrence(schedule: Schedule, n: number): Date {
  const start = schedule.startDate;
  if (schedule.frequency === RecurringFrequency.DAILY) return addDays(start, n);
  if (schedule.frequency === RecurringFrequency.WEEKLY) return addDays(start, 7 * n);
  const months = start.getUTCMonth() + (STEP_MONTHS[schedule.frequency] ?? 1) * n;
  const year = start.getUTCFullYear() + Math.floor(months / 12);
  const month = ((months % 12) + 12) % 12;
  const last = lastDayOf(year, month);
  return new Date(Date.UTC(year, month, schedule.repeatOnLastDay ? last : Math.min(start.getUTCDate(), last)));
}

/** Roughly how many dates fit between the start and `date` (never more than the true count). */
function estimate(schedule: Schedule, date: Date): number {
  const days = Math.floor((date.getTime() - schedule.startDate.getTime()) / DAY_MS);
  if (days <= 0) return 0;
  if (schedule.frequency === RecurringFrequency.DAILY) return days;
  if (schedule.frequency === RecurringFrequency.WEEKLY) return Math.floor(days / 7);
  const months = (date.getUTCFullYear() - schedule.startDate.getUTCFullYear()) * 12 + date.getUTCMonth() - schedule.startDate.getUTCMonth();
  return Math.max(0, Math.floor(months / (STEP_MONTHS[schedule.frequency] ?? 1)) - 1);
}

/**
 * The first date of the schedule after `after` (the first date of all when nothing has been made yet), or null once
 * past its end date.
 */
export function nextOccurrence(schedule: Schedule, after: Date | null): Date | null {
  let n = after ? estimate(schedule, after) : 0;
  if (after) while (occurrence(schedule, n).getTime() <= after.getTime()) n++;
  const date = occurrence(schedule, n);
  return schedule.endDate && date.getTime() > schedule.endDate.getTime() ? null : date;
}

/** The first date on or after `day` (resuming a paused schedule carries on from here). */
export const occurrenceOnOrAfter = (schedule: Schedule, day: Date): Date | null => nextOccurrence(schedule, addDays(day, -1));

/** The dates due from `from` up to `upTo` (both included), within the end date; at most MAX_DATES_PER_RUN. */
export function datesDue(schedule: Schedule, from: Date, upTo: Date): Date[] {
  const out: Date[] = [];
  for (let date: Date | null = from; date && date.getTime() <= upTo.getTime() && out.length < MAX_DATES_PER_RUN; date = nextOccurrence(schedule, date)) {
    if (schedule.endDate && date.getTime() > schedule.endDate.getTime()) break;
    out.push(date);
  }
  return out;
}

/** The next few dates from `from`, for showing what a schedule will do. */
export function upcoming(schedule: Schedule, from: Date | null, count: number): Date[] {
  const out: Date[] = [];
  for (let date = from; date && out.length < count; date = nextOccurrence(schedule, date)) out.push(date);
  return out;
}

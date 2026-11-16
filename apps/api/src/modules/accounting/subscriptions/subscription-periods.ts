import { RecurringFrequency } from '@prisma/client';
import { nextOccurrence, occurrenceOnOrAfter, type Schedule } from '../journals/recurring-dates';

export type SubscriptionTerms = { frequency: RecurringFrequency; startDate: Date; endDate?: Date | null; billInAdvance: boolean };
/** One period of a subscription, both days included. */
export type Period = { start: Date; end: Date };

const DAY_MS = 86_400_000;
/** At most this many periods of one subscription are invoiced in one run; the rest wait for the next. */
export const MAX_PERIODS_PER_RUN = 24;

/** Periods start on the start date's day of the month (or the month's last day when that is shorter). */
const starts = (terms: SubscriptionTerms, endDate: Date | null = null): Schedule => ({ frequency: terms.frequency, startDate: terms.startDate, endDate });

/** The period starting on `start`: up to the day before the next one starts. */
export function periodFrom(terms: SubscriptionTerms, start: Date): Period {
  return { start, end: new Date(nextOccurrence(starts(terms), start)!.getTime() - DAY_MS) };
}

/** The start of the period after the one starting on `start`; null when it would start after the end date. */
export function startAfter(terms: SubscriptionTerms, start: Date): Date | null {
  return nextOccurrence(starts(terms, terms.endDate ?? null), start);
}

/** The first period start, or null for a subscription that ends before it starts. */
export function firstStart(terms: SubscriptionTerms): Date | null {
  return terms.endDate && terms.endDate.getTime() < terms.startDate.getTime() ? null : terms.startDate;
}

/** The first period starting on or after `day` (resuming carries on from here); null past the end date. */
export function startOnOrAfter(terms: SubscriptionTerms, day: Date): Date | null {
  return occurrenceOnOrAfter(starts(terms, terms.endDate ?? null), day.getTime() < terms.startDate.getTime() ? terms.startDate : day);
}

/** A period is invoiced when it starts (billed in advance) or the day after it has ended (in arrears). */
export function isDue(terms: SubscriptionTerms, period: Period, today: Date): boolean {
  return terms.billInAdvance ? period.start.getTime() <= today.getTime() : period.end.getTime() < today.getTime();
}

/**
 * The periods to invoice now, from the one starting on `from`, oldest first; `next` is where the subscription stands
 * afterwards (null: past its end date), and `more` says the run's limit was reached with periods still due.
 */
export function periodsDue(terms: SubscriptionTerms, from: Date, today: Date, max = MAX_PERIODS_PER_RUN): { periods: Period[]; next: Date | null; more: boolean } {
  const periods: Period[] = [];
  let start: Date | null = from;
  while (start) {
    const period = periodFrom(terms, start);
    if (!isDue(terms, period, today)) return { periods, next: start, more: false };
    if (periods.length >= max) return { periods, next: start, more: true };
    periods.push(period);
    start = startAfter(terms, start);
  }
  return { periods, next: null, more: false };
}

const MONTHS = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];
const day = (d: Date) => `${d.getUTCDate()} ${MONTHS[d.getUTCMonth()]} ${d.getUTCFullYear()}`;

/** "1 Dec 2026 to 31 Dec 2026" (or the one day of a daily period), for invoice lines. */
export function periodLabel(period: Period): string {
  return period.start.getTime() === period.end.getTime() ? day(period.start) : `${day(period.start)} to ${day(period.end)}`;
}

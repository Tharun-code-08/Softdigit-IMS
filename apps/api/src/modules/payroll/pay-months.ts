import type { PayrollMethod } from '@prisma/client';
import { refused } from '../hr-setup/refusals';
import { dayBefore, formatDay, parseDay } from './pay-lines';

/**
 * Months of pay. No database here. A month is the UTC midnight of its first day, as `@db.Date` columns hold it. The new
 * payroll can begin with this one at the earliest, because September 2026 had two ceilings for PF.
 */
export const FIRST_PAY_MONTH = '2026-10';

/** From '2027-01', and back. */
export const monthStart = (month: string): Date => parseDay(`${month}-01`);
export const monthText = (day: Date): string => formatDay(day).slice(0, 7);

// Made once: a run asks for thousands of them.
const IN_WORDS = new Intl.DateTimeFormat('en-GB', { month: 'long', year: 'numeric', timeZone: 'UTC' });
/** 'January 2027' */
export const monthInWords = (day: Date): string => IN_WORDS.format(day);

/** The month so many months after the one of a day. */
export const monthsLater = (day: Date, count: number): Date => new Date(Date.UTC(day.getUTCFullYear(), day.getUTCMonth() + count, 1));

/** A month that the new payroll can be asked about: not before any of the days given, and at the latest 12 months after this one. */
export function checkedPayMonth(field: string, month: string, today: Date, ...notBefore: (Date | null)[]): Date {
  const earliest = Math.max(...[monthStart(FIRST_PAY_MONTH), ...notBefore].map((day) => day?.getTime() ?? 0));
  const [first, last, chosen] = [monthsLater(new Date(earliest), 0), monthsLater(today, 12), monthStart(month)];
  // This way round, because a text that is no date is neither before nor after a month. '2027' alone would be its January.
  if (chosen >= first && chosen <= last && monthText(chosen) === month) return chosen;
  throw refused(field, `Choose a month from ${monthInWords(first)} to ${monthInWords(last)}.`);
}

/**
 * The month that Pay setup is about when nobody asks for another one: the first month, or this one once that has begun.
 * While there is no start this month up to the 10th, because then people still work on its pay, and after that the next one.
 */
export function setupMonth(firstMonth: Date | null, today: Date): Date {
  const thisMonth = monthsLater(today, 0);
  if (firstMonth) return firstMonth > thisMonth ? firstMonth : thisMonth;
  return today.getUTCDate() <= 10 ? thisMonth : monthsLater(today, 1);
}

/** The first month from the first one of the new payroll on that has no finished run. `finished`: the months that have one. */
export function firstOpenMonth(firstMonth: Date, finished: readonly Date[]): Date {
  const isFinished = new Set(finished.map((month) => month.getTime()));
  let month = firstMonth;
  while (isFinished.has(month.getTime())) month = monthsLater(month, 1);
  return month;
}

/** The first day of the half-year for professional tax: the last 1 April or 1 October up to the day. */
export function halfYearStart(day: Date): Date {
  const april = new Date(Date.UTC(day.getUTCFullYear(), 3, 1));
  if (day < april) return monthsLater(april, -6);
  const october = monthsLater(april, 6);
  return day < october ? april : october;
}

/** Its last day, 30 September or 31 March. The half-years of ESI are the same. */
export const halfYearEnd = (day: Date): Date => dayBefore(monthsLater(halfYearStart(day), 6));

/** Which payroll makes the run of a month. */
export const methodOf = (month: Date, firstMonth: Date | null): PayrollMethod => (firstMonth && month >= firstMonth ? 'FULL' : 'SIMPLE');

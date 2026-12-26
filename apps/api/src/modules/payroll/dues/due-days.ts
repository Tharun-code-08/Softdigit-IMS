import { payMonth, type PayMonth } from '../month-pay';

/**
 * The last days to pay what a company owes to the state. No database here. The days themselves come from outside, because
 * the law can change them. A day that falls on a Sunday or a holiday stays as it is.
 */

/** The day of a year that a law value such as 09-30 names. A day that the month does not have is its last one. */
function dayOfYear(year: number, monthAndDay: string): Date {
  const [month, day] = monthAndDay.split('-').map(Number);
  return new Date(Date.UTC(year, month - 1, Math.min(day, payMonth(year, month).days)));
}

/** The first day with this name after another day. */
function firstAfter(day: Date, monthAndDay: string): Date {
  const sameYear = dayOfYear(day.getUTCFullYear(), monthAndDay);
  return sameYear > day ? sameYear : dayOfYear(day.getUTCFullYear() + 1, monthAndDay);
}

/** PF and ESI of a salary month: a day of the month after it. */
export function dueNextMonth(month: PayMonth, day: number): Date {
  const next = payMonth(month.start.getUTCFullYear(), month.start.getUTCMonth() + 2);
  return new Date(Date.UTC(next.start.getUTCFullYear(), next.start.getUTCMonth(), Math.min(day, next.days)));
}

/** Income tax on pay: `paidIn` is the month in which the money was paid, not the salary month. March has a day of its own. */
export const incomeTaxDue = (paidIn: PayMonth, { day, march }: { day: number; march: string }): Date =>
  (paidIn.start.getUTCMonth() === 2 ? firstAfter(paidIn.end, march) : dueNextMonth(paidIn, day));

/**
 * Professional tax of the half-year that begins on 1 April or 1 October, when it was cut in the usual month. A later cut has
 * a last day of its own: lateCutDue. `payBy`: that of April to September first.
 */
export function professionalTaxDue(halfYearStart: Date, { payBy }: { payBy: string[] }): Date {
  const half = ['04-01', '10-01'].indexOf(halfYearStart.toISOString().slice(5, 10));
  if (half < 0) throw new RangeError('A half-year begins on 1 April or 1 October.');
  return firstAfter(halfYearStart, payBy[half]);
}

/** Professional tax of somebody who had no pay in the month of the cut. `payDay`: of the first pay that follows. */
export const lateCutDue = (payDay: Date, { days }: { days: number }): Date => new Date(Date.UTC(payDay.getUTCFullYear(), payDay.getUTCMonth(), payDay.getUTCDate() + days));

/** The welfare fund of a calendar year. `month` is the one whose pay it is taken from. */
export const welfareFundDue = (year: number, { month, payBy }: { month: number; payBy: string }): Date => firstAfter(payMonth(year, month).end, payBy);

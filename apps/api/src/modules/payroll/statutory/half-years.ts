import { monthsLater } from '../pay-months';

/** The times that taxes go by. No database here. A half-year is its first day, 1 April or 1 October; a tax year starts in April. */
const APRIL = 3;

/** The first day of the tax year of a day: the last 1 April up to it. */
export function taxYearStart(day: Date): Date {
  const april = new Date(Date.UTC(day.getUTCFullYear(), APRIL, 1));
  return day < april ? monthsLater(april, -12) : april;
}

/** The month whose pay the professional tax of a half-year is taken from. `cutMonths`: as numbers from 1 to 12, that of April to September first. */
export function cutMonth(halfYear: Date, cutMonths: readonly number[]): Date {
  const month = cutMonths[halfYear.getUTCMonth() === APRIL ? 0 : 1] - 1;
  return new Date(Date.UTC(halfYear.getUTCFullYear() + (month < halfYear.getUTCMonth() ? 1 : 0), month, 1));
}

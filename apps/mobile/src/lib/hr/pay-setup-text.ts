import { addMonths, formatMonth, monthsBetween } from '@/lib/hr/dates';

/** What the setup of payroll lets somebody choose, from the website's features/hr/payroll/setup/setup-text. */

/** The places for professional tax. */
export const PLACE_KINDS = [
  { value: 'TOWN', title: 'Town or city' },
  { value: 'CHENNAI', title: 'Chennai' },
  { value: 'VILLAGE', title: 'Village' },
];

/** The new payroll can start with this month at the earliest, and at most 12 months ahead. The server has the same limits. */
export const FIRST_PAY_MONTH = '2026-10';
/** The months that it can start with, the earliest first. */
export const firstMonths = (today: string): string[] => monthsBetween(FIRST_PAY_MONTH, addMonths(today.slice(0, 7), 12)).reverse();

/** Months to choose from, for a SelectField. */
export const monthOptionsOf = (months: readonly string[]) => months.map((month) => ({ value: month, label: formatMonth(month) }));

/**
 * The month in the address that the pages of the new payroll are about before its start. '' without one, for a month that it cannot start
 * with, and after the start: from then on its first month counts. The website's features/hr/payroll/use-asked-month.
 */
export const askedMonth = (inAddress: string | undefined, firstMonth: string | null, months: readonly string[]): string =>
  inAddress && !firstMonth && months.includes(inAddress) ? inAddress : '';

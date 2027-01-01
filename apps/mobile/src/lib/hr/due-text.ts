import { addMonths, formatMonth, monthName } from '@/lib/hr/dates';

/** What the company pays to an authority, from the website's features/hr/dues/due-text. */
export const DUE_KINDS = { PF: 'PF', ESI: 'ESI', PROFESSIONAL_TAX: 'Professional tax', WELFARE_FUND: 'Welfare fund', INCOME_TAX: 'Income tax' };

/** "April to September 2026", "October 2026 to March 2027". `month`: the first one. */
export function halfYearText(month: string): string {
  const last = addMonths(month, 5);
  return `${month.slice(0, 4) === last.slice(0, 4) ? monthName(Number(month.slice(5, 7))) : formatMonth(month)} to ${formatMonth(last)}`;
}

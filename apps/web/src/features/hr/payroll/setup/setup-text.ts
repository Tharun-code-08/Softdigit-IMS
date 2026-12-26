import type { PlaceKind } from '@/hooks/use-pay-setup';
import { addMonths, formatMonth, formatRupees } from '../../data/dates';
import type { Choice, Option } from '../../ui/fields';

/** The new payroll can start with this month at the earliest, and at most 12 months ahead. The server has the same limits. */
export const FIRST_PAY_MONTH = '2026-10';
export function firstMonths(today: string): Option[] {
  const last = addMonths(today.slice(0, 7), 12);
  const months: Option[] = [];
  for (let month = FIRST_PAY_MONTH; month <= last; month = addMonths(month, 1)) months.push({ value: month, label: formatMonth(month) });
  return months;
}

/** The days of the month after on which salaries can be due. The server has the last one that the law allows. */
export const PAY_DAYS: Option[] = ['1st', '2nd', '3rd', '4th', '5th'].map((label, at) => ({ value: String(at + 1), label: `The ${label}` }));

export const PLACE_KINDS: Choice<PlaceKind>[] = [
  { value: 'TOWN', title: 'Town or city', body: 'With a corporation, a municipality or a town panchayat.' },
  { value: 'CHENNAI', title: 'Chennai', body: 'Greater Chennai Corporation.' },
  { value: 'VILLAGE', title: 'Village', body: 'With a village panchayat.' },
];

/** Which amount somebody pays. */
export const WHOSE_AMOUNT = 'Which one somebody pays goes by half of their pay in the tax year before, April to March.';

/** The bands of the average income of a half-year, from the limits up to which they go. */
export const bandTexts = (upTo: number[]): string[] => [
  ...upTo.map((limit, band) => (band === 0 ? `Up to ${formatRupees(limit)}` : `${formatRupees(upTo[band - 1] + 1)} to ${formatRupees(limit)}`)),
  `Above ${formatRupees(upTo[upTo.length - 1])}`,
];

/** What is wrong with the amounts as they were typed, by the name of the box. An empty box is no 0. */
export function amountProblems(typed: string[]): Record<string, string> {
  const amounts = typed.map((text) => (text.trim() === '' ? NaN : Number(text)));
  return Object.fromEntries(amounts.flatMap((amount, band) => {
    if (!Number.isInteger(amount) || amount < 0) return [[amountBox(band), 'Enter whole rupees, 0 or more.']];
    return amount < amounts[band - 1] ? [[amountBox(band), 'It cannot be lower than the one before it.']] : [];
  }));
}
export const amountBox = (band: number) => `amount${band}`;

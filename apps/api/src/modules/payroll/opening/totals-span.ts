import { fiscalYearOf } from '../../../common/utils/business-date';
import { NAME_COLUMN, NUMBER_COLUMN } from '../../../common/spreadsheets/list-file';
import { dayBefore } from '../pay-lines';
import { monthInWords, monthsLater } from '../pay-months';

/**
 * Which months and which numbers opening totals are about: what somebody was paid in the tax year before the first month of the
 * new payroll. No database here. A tax year starts in April.
 */
export type TotalsField = 'pay' | 'payWithoutBonus' | 'incomeTax' | 'ptFirstHalf' | 'ptSecondHalf' | 'lastYearPay';
/** `from`: null when the first month is an April, so that nothing of its tax year is before it. */
type TotalsSpan = { from: Date | null; until: Date; lastYear: { from: Date; to: Date }; fields: TotalsField[] };

const APRIL = 4;
const taxYearOf = (month: Date): Date => fiscalYearOf({ year: month.getUTCFullYear(), month: month.getUTCMonth() + 1, day: 1 }, APRIL).start;

export function totalsSpan(firstMonth: Date): TotalsSpan {
  const start = taxYearOf(firstMonth);
  const isWhole = start.getTime() === firstMonth.getTime();
  return {
    from: isWhole ? null : start,
    until: dayBefore(firstMonth),
    lastYear: { from: monthsLater(start, -12), to: dayBefore(start) },
    fields: isWhole ? ['lastYearPay'] : ['pay', 'payWithoutBonus', 'incomeTax', 'ptFirstHalf', ...(firstMonth > monthsLater(start, 6) ? (['ptSecondHalf'] as const) : []), 'lastYearPay'],
  };
}

/** The two half-years of professional tax in the tax year of a month, such as "April to September 2026". */
export function halvesInWords(firstMonth: Date): Record<'ptFirstHalf' | 'ptSecondHalf', string> {
  const start = taxYearOf(firstMonth);
  return { ptFirstHalf: monthsInWords(start, monthsLater(start, 5)), ptSecondHalf: monthsInWords(monthsLater(start, 6), monthsLater(start, 11)) };
}

/** "April 2027", "April to December 2026", "April 2026 to February 2027" */
export function monthsInWords(from: Date, to: Date): string {
  const [first, last] = [monthInWords(from), monthInWords(to)];
  return first === last ? first : `${from.getUTCFullYear() === to.getUTCFullYear() ? nameOfMonth(from) : first} to ${last}`;
}
/** "Salary of April 2027", "Salary from April to December 2026" */
const salaryOf = (from: Date, to: Date) => `Salary ${monthInWords(from) === monthInWords(to) ? 'of' : 'from'} ${monthsInWords(from, to)}`;
const nameOfMonth = (day: Date): string => monthInWords(day).split(' ')[0];

/** The columns of the file, and what to type in each. `empty`: what an empty one says about somebody who has no totals yet. */
export function totalsColumns(firstMonth: Date): { name: string; field: TotalsField | null; about: string; empty: string }[] {
  const { from, until, lastYear, fields } = totalsSpan(firstMonth);
  const last = monthsInWords(lastYear.from, lastYear.to);
  const columns: Partial<Record<TotalsField, [name: string, about: string, empty?: string]>> = {
    ...(from && ofThisYear(from, until)),
    lastYearPay: [`${salaryOf(lastYear.from, lastYear.to)} without bonus and gratuity`, `The salaries of ${last}. Professional tax is worked out from them.`, 'Leave it empty when you do not know them.'],
  };
  return [
    { name: NUMBER_COLUMN, field: null, about: 'Decides whose row it is. Do not change it.', empty: '' },
    { name: NAME_COLUMN, field: null, about: 'Only for you to read.', empty: '' },
    ...fields.map((field) => ({ name: columns[field]![0], field, about: columns[field]![1], empty: columns[field]![2] ?? '' })),
  ];
}

function ofThisYear(from: Date, until: Date): Record<Exclude<TotalsField, 'lastYearPay'>, [name: string, about: string, empty?: string]> {
  const [months, march] = [monthsInWords(from, until), monthInWords(monthsLater(from, -1))];
  const next = nameOfMonth(monthsLater(until, 1));
  const salaries = from.getTime() === monthsLater(until, 0).getTime() ? `The salary of ${months}, also when it is paid in ${next}.` : `The salaries of ${months}, also when ${nameOfMonth(until)} is paid in ${next}.`;
  const halves = halvesInWords(from);
  const tax = ['What was taken in this half-year. Type 0 or "Not taken yet" when nothing was taken.', 'Leave it empty when you do not know it.'] as const;
  return {
    pay: [salaryOf(from, until), `${salaries} Not the salary of ${march}, paid in April.`],
    payWithoutBonus: ['Of it without bonus and gratuity', 'The same salaries without bonus and gratuity.'],
    incomeTax: ['Income tax taken from it', 'The income tax that was taken from these salaries.', 'Left empty it is 0.'],
    ptFirstHalf: [`Professional tax ${halves.ptFirstHalf}`, ...tax],
    ptSecondHalf: [`Professional tax ${halves.ptSecondHalf}`, ...tax],
  };
}

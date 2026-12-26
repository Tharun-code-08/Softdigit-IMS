import type { OpeningAmounts, OpeningTotals, TotalsField } from '@/hooks/use-opening-totals';
import { rupees } from '../payroll-format';

/** The words that stand for 0 in a half-year of professional tax, here as in the file. */
const NOT_TAKEN = 'Not taken yet';
const isTax = (field: TotalsField) => field === 'ptFirstHalf' || field === 'ptSecondHalf';
const isNeeded = (field: TotalsField) => field === 'pay' || field === 'payWithoutBonus';
const isZero = (amount: string) => Number(amount) === 0;

/** One number of somebody who has totals. */
export function shownAmount(field: TotalsField, amount: string | null): string {
  if (amount === null) return isTax(field) ? 'Nobody has said' : 'Not known';
  return isTax(field) && isZero(amount) ? NOT_TAKEN : rupees(amount);
}

export type TypedTotals = Record<TotalsField, string>;
export const typedOf = (totals: OpeningAmounts | null): TypedTotals => {
  const text = (field: TotalsField) => { const amount = totals?.[field] ?? null; return amount !== null && isTax(field) && isZero(amount) ? NOT_TAKEN : (amount ?? ''); };
  return { pay: text('pay'), payWithoutBonus: text('payWithoutBonus'), incomeTax: text('incomeTax'), ptFirstHalf: text('ptFirstHalf'), ptSecondHalf: text('ptSecondHalf'), lastYearPay: text('lastYearPay') };
};

const AMOUNT = /^\d{1,12}(\.\d{1,2})?$/;
/** As the server takes it; null for an empty field. */
function amountOf(field: TotalsField, typed: string): string | null {
  const text = typed.replace(/[₹,\s]/g, '');
  if (!text) return null;
  return isTax(field) && text.toLowerCase() === 'nottakenyet' ? '0' : text;
}

/** What is sent, and what is wrong by field. What this first month does not ask for is 0, or null where null is possible. */
export function readTotals(typed: TypedTotals, columns: OpeningTotals['columns']): { amounts: OpeningAmounts; wrong: Record<string, string> } {
  const asked = columns.map(({ field }) => field);
  const read = (field: TotalsField) => (asked.includes(field) ? amountOf(field, typed[field]) : null);
  const wrong = asked.flatMap((field): [string, string][] => {
    const amount = read(field);
    if (amount === null) return isNeeded(field) ? [[field, 'Type the salary, or 0.']] : [];
    return AMOUNT.test(amount) ? [] : [[field, 'Type an amount such as 145000 or 145000.50.']];
  });
  return {
    amounts: {
      pay: read('pay') ?? '0', payWithoutBonus: read('payWithoutBonus') ?? '0', incomeTax: read('incomeTax') ?? '0',
      ptFirstHalf: read('ptFirstHalf'), ptSecondHalf: read('ptSecondHalf'), lastYearPay: read('lastYearPay'),
    },
    wrong: Object.fromEntries(wrong),
  };
}

export function openingPath(month: string, onlyMissing = false, page: '' | '/import' = ''): string {
  const query = new URLSearchParams({ ...(month && { month }), ...(onlyMissing && { show: 'missing' }) }).toString();
  return `/hr/payroll/opening${page}${query && `?${query}`}`;
}

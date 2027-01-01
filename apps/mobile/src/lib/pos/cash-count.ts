import type { FieldErrors } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { parseAmount } from '@/lib/payment-form';

/** Counting the drawer: at the start of a shift or a day, and at its end. Pure rules, tested in cash-count.test.ts. */

/** Typed cash as a number, or null while it is none: "1,500" and "1500." are 1500. */
export const cashOf = (typed: string): number | null => parseAmount(typed.trim().replace(/\.$/, ''));

const paise = (value: number) => Math.round(value * 100);

/**
 * A count against the cash the server expects: positive when over, negative when short, null until a valid count is typed. It is
 * shown before it is sent; the server works out and keeps the real difference.
 */
export function cashDifference(expected: string | number, counted: string): number | null {
  const cash = cashOf(counted);
  return cash === null ? null : (paise(cash) - paise(Number(expected))) / 100;
}

/** "over ₹5.00", "short ₹5.00", or null when it matched. */
export function overOrShort(difference: number): string | null {
  return difference === 0 ? null : `${difference > 0 ? 'over' : 'short'} ${formatMoney(Math.abs(difference))}`;
}

/** What the count comes to, for the line under its field. */
export function differenceText(difference: number | null): string | undefined {
  if (difference === null) return undefined;
  return difference === 0 ? 'Matches the expected cash.' : `${difference > 0 ? 'Over' : 'Short'} by ${formatMoney(Math.abs(difference))}.`;
}

/** The server takes no longer reason. */
export const REASON_MOST = 300;
export type CashCount = { counted: string; reason: string };
export const NO_COUNT: CashCount = { counted: '', reason: '' };
/** What both the end of a shift and that of a day take. */
export type CountBody = { actualCash: number; varianceReason?: string };

const LIKE = 'like 1500 or 1500.50.';

/** What is wrong with the cash at the start, by field. Left empty it is right: each page says what that means. */
export const openingProblems = ({ opening }: { opening: string }): FieldErrors => (opening.trim() && cashOf(opening) === null ? { opening: `Enter the cash in the drawer, ${LIKE}` } : {});

/** The count as it is sent, or what is wrong with it. A difference needs a reason, as on the server. */
export function countBody({ counted, reason }: CashCount, expected: string | number): { body: CountBody; problems: null } | { body: null; problems: FieldErrors } {
  const cash = cashOf(counted);
  if (cash === null) return { body: null, problems: { counted: `Enter the cash you have counted, ${LIKE}` } };
  if (cashDifference(expected, counted) === 0) return { body: { actualCash: cash }, problems: null };
  const why = reason.trim();
  return why ? { body: { actualCash: cash, varianceReason: why }, problems: null } : { body: null, problems: { reason: 'Say why the cash differs.' } };
}

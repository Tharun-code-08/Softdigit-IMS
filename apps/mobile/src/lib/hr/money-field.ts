import { rupees } from '@/lib/hr/payroll-format';

/** An amount in rupees as it is typed: digits, and at most two of them after a point. A pasted "₹25,000.50" or "Rs. 25,000" works too. */
export function typedAmount(text: string): string {
  const [whole, ...rest] = text.replace(/rs\.?/gi, '').replace(/[^\d.]/g, '').split('.');
  return rest.length === 0 ? whole : `${whole}.${rest.join('').slice(0, 2)}`;
}

/** The number to send, or null while there is none. */
export const amountOf = (typed: string): number | null => (/\d/.test(typed) ? Number(typed) : null);

type Limits = { isNeeded?: boolean; least?: number; most?: number };
/** What is wrong before anything is sent, or undefined. */
export function amountProblem(typed: string, { isNeeded = true, least = 0, most }: Limits = {}): string | undefined {
  const amount = amountOf(typed);
  if (amount === null) return isNeeded ? 'Enter an amount.' : undefined;
  if (amount < least) return `Enter at least ${rupees(least)}.`;
  return most !== undefined && amount > most ? `Enter at most ${rupees(most)}.` : undefined;
}

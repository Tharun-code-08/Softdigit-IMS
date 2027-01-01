/**
 * Amounts of payroll. They come from the server as text, such as "6400.50", and go back as text. Two of them are compared and added up
 * in whole paise, as rupees with decimals do not add up exactly. What the server has added up is never worked out again.
 */
export const paise = (amount: string | number): number => Math.round(Number(amount) * 100);

/** As the server writes an amount: "6400.50". What is left out or null counts nothing. */
export const sumOf = (amounts: readonly (string | number | null | undefined)[]): string => (amounts.reduce<number>((sum, amount) => sum + paise(amount ?? 0), 0) / 100).toFixed(2);

/** An amount above 0, as the server takes it. */
export const AN_AMOUNT = /^(?=.*[1-9])\d{1,9}(\.\d{1,2})?$/;
export const WRONG_AMOUNT = 'Type an amount above 0, such as 5000 or 5000.50.';

/** What HrMoneyField holds (components/hr/HrFields) as the server takes it: "5000." is 5000, and ".5" is 0.5. Empty: there is none. */
export function sentAmount(typed: string): string {
  if (!/\d/.test(typed)) return '';
  const [whole, rest] = typed.trim().split('.');
  return `${whole.replace(/^0+(?=\d)/, '') || '0'}${rest ? `.${rest}` : ''}`;
}
/** What is wrong with an amount that has to be above 0, or undefined. */
export const wrongAmount = (typed: string): string | undefined => (AN_AMOUNT.test(sentAmount(typed)) ? undefined : WRONG_AMOUNT);

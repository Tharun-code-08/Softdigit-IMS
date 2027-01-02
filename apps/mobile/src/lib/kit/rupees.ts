/**
 * Amounts in words: one way to write the digits and the sign, and two looks. `rupees` leaves the paise out where there are none,
 * and `exactRupees` always has them, as a bill does.
 */
type Amount = string | number | null | undefined;

const isNothing = (value: Amount) => value === null || value === undefined || value === '';
const digits = (amount: number, least: number) => amount.toLocaleString('en-IN', { minimumFractionDigits: least, maximumFractionDigits: 2 });
/** The sign stands before the ₹, and what is written as 0 has none. */
const withSign = (amount: number, text: string) => `${amount < 0 && /[1-9]/.test(text) ? '-' : ''}₹${text}`;

/** Whole amounts without decimals, any other with both of them: "6,400" and "6,400.50", never "6,400.5". */
export function money(value: Amount): string {
  if (isNothing(value)) return '—';
  const amount = Number(value);
  return digits(amount, amount % 1 === 0 ? 0 : 2);
}
/** "₹6,400.50", "-₹4,295" below 0, or a dash when there is none. */
export function rupees(value: Amount): string {
  return isNothing(value) ? '—' : withSign(Number(value), money(Math.abs(Number(value))));
}
/** "₹6,400.00" and "-₹4,295.00". What is missing, or is no number, is ₹0.00. */
export function exactRupees(value: Amount): string {
  const amount = Number(value ?? 0);
  return Number.isFinite(amount) ? withSign(amount, digits(Math.abs(amount), 2)) : '₹0.00';
}

/** One decimal, and none from a hundred on. */
const shortened = (amount: number) => Number(amount.toFixed(amount >= 100 ? 0 : 1));
const SIZES = [
  // What is rounded up to 100 of one size is 1 of the next: "₹1 L", never "₹100K".
  { size: 1e7, from: 99.95e5, name: ' Cr' },
  { size: 1e5, from: 99.95e3, name: ' L' },
  { size: 1e3, from: 999.5, name: 'K' },
] as const;
/**
 * For a narrow tile: "₹3.4 Cr", "₹1.2 L" and "₹5.2K", as the charts of the website write them. Give the full amount to a screen
 * reader beside it (`spoken` of KpiTile).
 */
export function shortRupees(value: Amount): string {
  if (isNothing(value)) return '—';
  const amount = Math.abs(Number(value));
  const unit = SIZES.find(({ from }) => amount >= from);
  return withSign(Number(value), unit ? `${shortened(amount / unit.size)}${unit.name}` : digits(Math.round(amount), 0));
}

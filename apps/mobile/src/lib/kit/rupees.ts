/** Amounts in words. */

/** Whole amounts without decimals, any other with both of them: "6,400" and "6,400.50", never "6,400.5". */
export function money(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  const amount = Number(value);
  return amount.toLocaleString('en-IN', { minimumFractionDigits: amount % 1 === 0 ? 0 : 2, maximumFractionDigits: 2 });
}
/** "₹6,400.50", "-₹4,295" below 0, or a dash when there is none. */
export function rupees(value: string | number | null | undefined): string {
  if (value === null || value === undefined || value === '') return '—';
  return Number(value) < 0 ? `-₹${money(-Number(value))}` : `₹${money(value)}`;
}

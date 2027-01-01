/**
 * Measured units (kg, l) are entered in two parts: the whole part in the main
 * unit and the remainder in a smaller unit (g, ml). One thousand of the small
 * unit carries into the main one, and the two parts are submitted as one
 * quantity, so stock ledgers and documents keep seeing single numbers.
 */

export type SplitUnit = { main: string; sub: string };

/** kg and litre get a second, smaller unit in the quantity column. */
export function splitQtyUnit(uom: string | undefined): SplitUnit | null {
  const code = (uom ?? '').trim().toLowerCase();
  if (['kg', 'kgs'].includes(code)) return { main: 'kg', sub: 'g' };
  if (['l', 'ltr'].includes(code)) return { main: 'l', sub: 'ml' };
  return null;
}

/** A combined value as it is typed: the whole part in the main unit, the rest in the small one. */
export function splitForInput(total: number): { main: string; sub: string } {
  const clamped = Math.max(0, Number(total) || 0);
  const main = Math.floor(clamped);
  const sub = Math.round((clamped - main) * 1000 * 1000) / 1000;
  return { main: main ? String(main) : '', sub: sub ? String(sub) : '' };
}

/** What the two typed parts add up to (and what stays in the boxes), with the carry past 1000 applied. */
export function combineSplitQty(mainRaw: string, subRaw: string): { main: string; sub: string; total: number } {
  let main = mainRaw;
  let sub = subRaw;
  if (Number(sub) >= 1000) {
    const carry = Math.floor(Number(sub) / 1000);
    const rest = Math.round((Number(sub) - carry * 1000) * 100) / 100;
    main = String((Number(main) || 0) + carry);
    sub = rest ? String(rest) : '';
  }
  const total = Math.round(((Number(main) || 0) + (Number(sub) || 0) / 1000) * 10_000) / 10_000;
  return { main, sub, total };
}

/** Stock quantities can be fractional ("in points"); shown without trailing zeros. */
export function formatStockQty(value: number | string | undefined): string {
  const n = Number(value);
  if (!Number.isFinite(n)) return '0';
  return String(Math.round(n * 10_000) / 10_000);
}

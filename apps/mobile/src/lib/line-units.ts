/**
 * Grams of what is kept in kilograms, and millilitres of what is kept in litres: what a kitchen takes out is weighed, and nobody types 0.4 for 400 g. The
 * phone works it out by itself, also without a signal, and the document always goes out in the unit that the product is kept in. Pure rules, tested in
 * line-units.test.ts.
 */
type Family = { offer: readonly string[]; size: Readonly<Record<string, number>> };

/** How much each unit holds of the smallest of its kind. They are those of the server (modules/units/units.service), which the test holds them to. */
const FAMILIES: readonly Family[] = [
  { offer: ['KG', 'G'], size: { KG: 1000, KGS: 1000, KILOGRAM: 1000, KILOGRAMS: 1000, G: 1, GM: 1, GMS: 1, GRAM: 1, GRAMS: 1 } },
  { offer: ['L', 'ML'], size: { L: 1000, LTR: 1000, LITRE: 1000, LITRES: 1000, LITER: 1000, LITERS: 1000, ML: 1, MLT: 1, MILLILITRE: 1, MILLILITRES: 1 } },
];
/** Stock of a guest house has four decimals. */
const DECIMALS = 10_000;

const codeOf = (unit: string): string => unit.trim().toUpperCase();
const familyOf = (code: string): Family | undefined => FAMILIES.find(({ size }) => size[code] !== undefined);

/** It is weighed or poured, and not counted. */
export const isMeasured = (unit: string): boolean => familyOf(codeOf(unit)) !== undefined;

/** What else a quantity can be typed in, of a product that is kept in `stockUnit`: G for KG. Nothing for what is counted. */
export function otherUnits(stockUnit: string): string[] {
  const code = codeOf(stockUnit);
  const family = familyOf(code);
  return family ? family.offer.filter((unit) => family.size[unit] !== family.size[code]) : [];
}

/** How many of `to` one of `from` is, as two numbers, so that nothing is lost by dividing first. Null where the one does not measure the other. */
function sizes(from: string, to: string): { of: number; by: number } | null {
  const [one, other] = [codeOf(from), codeOf(to)];
  const size = familyOf(one)?.size;
  return size?.[other] === undefined ? null : { of: size[one], by: size[other] };
}

/**
 * What was typed in `unit`, in the unit that the product is kept in: 400 G are 0.4 KG. Without a `unit` it is that one already. NaN where the one does not
 * measure the other: 400 would leave the stock as it was typed, and that can be a thousand times too much.
 */
export function inStockUnit(quantity: number, unit: string | undefined, stockUnit: string): number {
  if (unit === undefined) return quantity;
  const size = sizes(unit, stockUnit);
  // Divided last: 0.15 G are half of the last decimal, which goes up as on the server, and not a hair less.
  return size ? Math.round((quantity * (size.of * DECIMALS)) / size.by) / DECIMALS : NaN;
}

/** The way back, for what is added to a line that is typed in `unit`, such as by a scan: one more KG are 1000 G. */
export function inTypedUnit(quantity: number, unit: string | undefined, stockUnit: string): number {
  if (unit === undefined) return quantity;
  const size = sizes(stockUnit, unit);
  return size ? (quantity * size.of) / size.by : NaN;
}

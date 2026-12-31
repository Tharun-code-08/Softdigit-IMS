import { isCountWord, isDozen, isMeasure, isOneByOne, measureRatio, sameUnit, unitSaid } from './unit-words';

/** A product's own unit and the other units set up on it, as `UNIT_FACTS` reads them. */
export type UnitFacts = { uom?: string | null; units?: Array<{ factor: unknown; uom: { code: string; wholeNumber?: boolean } }> };
export const UNIT_FACTS = { uom: true, units: { select: { factor: true, uom: { select: { code: true, wholeNumber: true } } } } } as const;

/**
 * A quantity as a person wrote it, in the unit the product is kept in. Every WhatsApp and assistant document goes through here,
 * because a document service takes a unit it does not know as the product's own: "500 g" of sugar kept in KG would be 500 KG.
 *
 * - `same`: written in the stock unit, or in none.
 * - `unit`: written in a unit set up on the product (BOX of 12): the document keeps that unit, and its rate is for one of it.
 * - `converted`: grams to kilos, a dozen, or a box whose size the person gave: the document is in the stock unit.
 * - `ask`: nobody but the person knows. `pack`: how many are in one of them; `quantity`: how much it is in the stock unit.
 */
export type InStock =
  | { how: 'same'; quantity: number; unit: string; factor: 1 }
  | { how: 'unit'; quantity: number; unit: string; factor: number; stock: { quantity: number; unit: string } }
  | { how: 'converted'; quantity: number; unit: string; factor: number; measure: boolean }
  | { how: 'ask'; ask: 'pack' | 'quantity'; written: string; unit: string };

/** Quantities are kept to three decimals. */
const round3 = (n: number) => Math.round((n + Number.EPSILON) * 1000) / 1000;

export function inStockUnit(facts: UnitFacts, quantity: number, writtenUnit: string | null | undefined, pack?: number | null): InStock {
  const written = unitSaid(writtenUnit);
  const unit = facts.uom?.trim() || written || 'NOS';
  if (!written || sameUnit(written, unit)) return { how: 'same', quantity, unit, factor: 1 };
  const ask = (what: 'pack' | 'quantity'): InStock => ({ how: 'ask', ask: what, written, unit });
  const convert = (factor: number, measured: boolean): InStock => {
    const total = round3(quantity * factor);
    return (quantity > 0 && total === 0) || (isCountWord(unit) && !Number.isInteger(total)) ? ask('quantity') : { how: 'converted', quantity: total, unit, factor, measure: measured };
  };

  const ratio = measureRatio(written, unit);
  if (ratio !== null) return convert(ratio, true);
  const own = facts.units?.find((u) => sameUnit(u.uom.code, written));
  if (own) {
    const factor = Number(own.factor);
    const total = round3(quantity * factor);
    if (!(factor > 0) || (own.uom.wholeNumber && !Number.isInteger(quantity)) || (isCountWord(unit) && !Number.isInteger(total))) return ask('quantity');
    return { how: 'unit', quantity, unit: own.uom.code, factor, stock: { quantity: total, unit } };
  }
  if (pack && pack > 0) return convert(pack, false);
  if (isDozen(written) && isCountWord(unit)) return convert(12, false);
  if (isOneByOne(written, unit)) return { how: 'same', quantity, unit, factor: 1 };
  return ask(isMeasure(written) || isCountWord(written) ? 'quantity' : 'pack');
}

/** What the person is asked, in words that can be answered with a number. */
export const unitQuestion = (a: { ask: 'pack' | 'quantity'; written: string; unit: string }): string =>
  a.ask === 'pack' ? `how many ${a.unit} are in one ${a.written}?` : `it is kept in ${a.unit}, not ${a.written}: how many ${a.unit} is it?`;

/** Money for one unit, to the paisa: what the document will keep, so the draft shows the total it will really have. */
export const perUnitMoney = (n: number): number => Math.round((n + Number.EPSILON) * 100) / 100;

/**
 * A rate said for another unit than the quantity ("500 g at ₹45/kg", "2 kg at ₹5 per 100 g"), both in the larger of the two.
 * A rate for a unit that cannot be compared (per packet, for a quantity in boxes) is left out: it would be wrong.
 */
export function withRatePer<T extends { quantity: number | null; unit: string | null; rate: number | null }>(line: T, per: string | null): T {
  if (line.rate === null || line.quantity === null || !per || !line.unit || sameUnit(per, line.unit)) return line;
  const ratio = measureRatio(per, line.unit);
  if (ratio === null) return { ...line, rate: null };
  return ratio > 1 ? { ...line, quantity: round3(line.quantity / ratio), unit: per } : { ...line, rate: perUnitMoney(line.rate / ratio) };
}

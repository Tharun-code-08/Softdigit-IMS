import type { TypedLine } from '../../reading/typed-reading.service';
import { ProductFinder, isNotFound, type FoundProduct, type NotFound } from './product-finder.service';
import { saidExpiry, saidNumber, saidRate, saidUnit } from './said-values';
import { inStockUnit, perUnitMoney, unitQuestion, withRatePer } from '@/modules/units/stock-unit';
import { ToolRefusal } from './tool-refusal';

/** A line of a document as a tool was given it. */
export type SaidLine = Record<string, unknown>;
export type ReadLine = { raw: SaidLine; said: string; quantity: number; unit: string | null; found: FoundProduct | NotFound };

/** Reads every line before anything is decided, so all that is unclear is asked about at once, never one line at a time. */
export function readLines(finder: ProductFinder, raws: SaidLine[]): ReadLine[] {
  const lines = raws.map((raw) => ({ raw: raw ?? {}, said: ProductFinder.said(raw ?? {}), quantity: saidNumber(raw?.quantity), unit: saidUnit(raw?.quantity, raw?.unit ?? raw?.uom), found: finder.find(raw ?? {}) }));
  const without = lines.filter((l) => l.quantity === null || l.quantity <= 0);
  if (without.length) {
    const names = without.map((l) => (isNotFound(l.found) ? l.said : l.found.description)).join(', ');
    throw new ToolRefusal(`Each item needs a quantity above zero. Ask how many of: ${names}. Never fill in a quantity yourself.`);
  }
  return lines as ReadLine[];
}

export const allFound = (lines: ReadLine[]): lines is Array<ReadLine & { found: FoundProduct }> => lines.every((l) => !isNotFound(l.found));

/** A known product that cannot be used here (kept in another store, switched off): the person decides that first. */
export function notUsable(lines: ReadLine[]): NotFound | null {
  const stuck = lines.filter((l): l is ReadLine & { found: NotFound } => isNotFound(l.found) && Boolean(l.found.known));
  return stuck.length ? { clarify: stuck.map((l) => l.found.clarify).join(' '), candidates: stuck.flatMap((l) => l.found.candidates ?? []) } : null;
}

/** What to ask about every open line, in one answer. */
export function askAll(lines: ReadLine[]): NotFound {
  const open = lines.filter((l): l is ReadLine & { found: NotFound } => isNotFound(l.found));
  return { clarify: open.map((l) => l.found.clarify).join(' '), candidates: open.flatMap((l) => l.found.candidates ?? []) };
}

/** The quantity, unit and price of a line, together: a price for another unit ("500 g at 45/kg") brings the quantity into it. */
function priced(l: ReadLine, price: string): { quantity: number; unit: string | null; rate: number | null } {
  const { rate, per } = saidRate(l.raw[price]);
  const out = withRatePer({ quantity: l.quantity as number | null, unit: l.unit, rate }, per);
  return { ...out, quantity: out.quantity ?? l.quantity };
}

const text = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim().slice(0, 60) : undefined);

/** The lines for a list draft: a known product by its code, an open one by the words that were said. */
export const toTyped = (lines: ReadLine[], price: string): TypedLine[] =>
  lines.map((l) => {
    const [batch, expiry] = [text(l.raw.batch_number), saidExpiry(l.raw.expiry_date)];
    return {
      name: isNotFound(l.found) ? l.said : l.found.description,
      code: isNotFound(l.found) ? null : l.found.productCode || null,
      ...priced(l, price),
      ...(batch ? { batch } : {}),
      ...(expiry ? { expiry } : {}),
    };
  });

/** A line as its document takes it. `uom` is set only for another unit of the product than its stock unit. */
export type SettledLine = {
  found: FoundProduct;
  raw: SaidLine;
  label: string;
  quantity: number;
  uom?: string;
  rate: number;
  stock: { quantity: number; unit: string };
  /** "10 KG", "2 BOX (24 PCS)", "500 g = 0.5 KG": what the person checks. */
  shown: string;
};
type Found = ReadLine & { found: FoundProduct };

/**
 * Every line in its product's units, at the price said or the product's own. Null when the person has to say something first (how
 * many are in a box, what a price is for): the order is then kept as a list draft, which asks.
 */
export function settleLines(lines: Found[], price: { field: string; own: (p: FoundProduct) => unknown }): SettledLine[] | null {
  const out: SettledLine[] = [];
  for (const l of lines) {
    const { quantity, unit, rate } = priced(l, price.field);
    const own = Number(price.own(l.found));
    const line = inStock(l, quantity, unit);
    if (!line) return null;
    const { factor, measure } = line;
    // Grams at a price that is not the product's own: for a kilo, or for the lot?
    if (rate !== null && measure && rate !== own) return null;
    const target = line.uom ? factor : 1;
    const each = rate === null || measure ? own * target : line.uom ? rate : factor === 1 ? rate : perUnitMoney(rate / factor);
    if (!Number.isFinite(each) || each < 0) throw new ToolRefusal(`There is no valid price for ${l.found.description}. Ask the person for the price.`);
    out.push({ ...line.settled, rate: each });
  }
  return out;
}

/** The same for a document that is kept in stock units and has no prices (a transfer, a write-off); or what to ask. */
export function stockLines(lines: Found[]): SettledLine[] | { clarify: string } {
  const read = lines.map((l) => ({ l, line: inStock(l, l.quantity, l.unit) }));
  const open = read.filter((r) => !r.line);
  if (open.length) {
    const ask = open.map(({ l }) => {
      const found = inStockUnit(l.found, l.quantity, l.unit);
      return found.how === 'ask' ? `${l.found.description}: ${unitQuestion(found)}` : '';
    });
    return { clarify: `Ask the person: ${ask.join(' ')} Then give the quantity in the product's own unit.` };
  }
  return read.map(({ line }) => ({ ...line!.settled, rate: 0, quantity: line!.settled.stock.quantity, uom: line!.settled.stock.unit }));
}

function inStock(l: Found, quantity: number, unit: string | null): { settled: Omit<SettledLine, 'rate'>; uom?: string; factor: number; measure: boolean } | null {
  const got = inStockUnit(l.found, quantity, unit);
  if (got.how === 'ask') return null;
  const base = { found: l.found, raw: l.raw, label: `${l.found.description} (${l.found.productCode})`, quantity: got.quantity };
  if (got.how === 'unit') return { settled: { ...base, uom: got.unit, stock: got.stock, shown: `${got.quantity} ${got.unit} (${got.stock.quantity} ${got.stock.unit})` }, uom: got.unit, factor: got.factor, measure: false };
  const stock = { quantity: got.quantity, unit: got.unit };
  return got.how === 'same'
    ? { settled: { ...base, stock, shown: `${got.quantity} ${got.unit}` }, factor: 1, measure: false }
    : { settled: { ...base, stock, shown: `${quantity} ${unit} = ${got.quantity} ${got.unit}` }, factor: got.factor, measure: got.measure };
}

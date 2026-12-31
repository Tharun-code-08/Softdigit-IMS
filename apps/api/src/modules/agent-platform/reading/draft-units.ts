import { inStockUnit, perUnitMoney, type UnitFacts } from '@/modules/units/stock-unit';
import type { DraftAction, DraftEdit, DraftLine, ReadingDraft } from './reading-draft';

/** What a product says about its lines: its units and its own price for this kind of document. */
export type ProductFacts = UnitFacts & { price: number | null; expiryTracking?: string | null };

/** Goods issues and unused-stock returns work their units out against the issue itself; a price list has none; new products bring their own. */
const SETTLED: ReadonlySet<DraftAction> = new Set(['purchase_order', 'goods_receipt', 'sales_order', 'quotation', 'customer_return', 'delivery_note', 'supplier_return', 'supplier_bill', 'stocktake', 'opening_stock']);
/** Drafts that take the product's own price where the person gave none. */
const PRICED: ReadonlySet<DraftAction> = new Set(['purchase_order', 'goods_receipt', 'sales_order', 'quotation', 'customer_return']);
export const settlesUnits = (action: DraftAction): boolean => SETTLED.has(action);

/** The line's quantity in the product's stock unit: what is counted, compared with stock, or shared over a record's rows. */
export const stockQuantity = (line: DraftLine): number => line.stock?.quantity ?? line.quantity ?? 0;

/**
 * Works out every line's quantity in the product's unit, from what was written, each time the draft is made or changed (a line's
 * product may only be known later, or change). Afterwards `quantity`, `unit` and `rate` go together: quantity times rate is the
 * line's value, and the document can take the three as they are.
 */
export function settleUnits(draft: ReadingDraft, products: ReadonlyMap<string, ProductFacts>): void {
  if (!settlesUnits(draft.action)) return;
  for (const line of draft.lines) {
    delete line.unitAsk;
    delete line.needsExpiry;
    const facts = line.productId ? products.get(line.productId) : undefined;
    if (line.removed || !facts) continue;
    if (draft.action === 'goods_receipt' && facts.expiryTracking === 'MANDATORY' && !line.expiry) line.needsExpiry = true;
    if (line.quantity === null) continue;
    const written = line.said ?? { quantity: line.quantity, unit: line.unit };
    const found = inStockUnit(facts, written.quantity, written.unit, line.pack);
    delete line.stock;
    if (found.how === 'ask') {
      line.quantity = written.quantity;
      line.unit = written.unit;
      delete line.said;
      line.unitAsk = { ask: found.ask, written: found.written, unit: found.unit };
      continue;
    }
    // How many stock units one unit of the line's rate is for, now and before.
    const target = found.how === 'unit' ? found.factor : 1;
    if (PRICED.has(draft.action) && facts.price !== null && (line.rateFromCatalog || (line.rate === null && facts.price > 0))) {
      line.rate = perUnitMoney(facts.price * target);
      line.rateFromCatalog = true;
    } else if (line.rate !== null) {
      if (line.rateFactor === undefined && found.how === 'converted' && found.measure) askRate(line, found.unit);
      else if ((line.rateFactor ?? found.factor) !== target) line.rate = perUnitMoney((line.rate * target) / (line.rateFactor ?? found.factor));
    }
    line.rateFactor = target;
    line.quantity = found.quantity;
    line.unit = found.unit;
    if (found.how === 'converted') line.said = { ...written, factor: found.factor, measure: found.measure };
    else delete line.said;
    if (found.how === 'unit') line.stock = found.stock;
  }
}

/** "500 g at ₹45": for a kilo, or for the 500 g? Only the person knows, and the two are far apart. */
function askRate(line: DraftLine, unit: string): void {
  if (!line.doubts.some((d) => d.fields.includes('rate'))) line.doubts.push({ fields: ['rate'], text: `is ₹${line.rate} the price of 1 ${unit}? If it is, type ${line.rate}; if not, type the price of 1 ${unit}.` });
}

/** Edits from the web table, where "500 g" is shown as 0.5 KG: a figure typed there is in the unit shown, not the one written. */
export const asShown = (draft: ReadingDraft, edits: DraftEdit[]): DraftEdit[] =>
  edits.flatMap((edit) => {
    const line = edit.op === 'set' && edit.field === 'quantity' ? draft.lines?.find((l) => l.index === edit.line) : undefined;
    return line?.said && line.unit ? [edit, { op: 'set' as const, line: line.index, field: 'unit' as const, value: line.unit }] : [edit];
  });

/** The line's price for one stock unit, for a record that is kept in stock units. */
export const stockRate = (line: DraftLine): number => perUnitMoney((line.rate ?? 0) / (line.rateFactor ?? 1));

/** Before the line's quantity, unit or product changes: back to what was written, so it is worked out afresh. */
export function editQuantity(line: DraftLine, quantity: number): void {
  if (line.said) line.said.quantity = quantity;
  line.quantity = quantity;
  // Asked how much it is in the stock unit, the answer is in the stock unit.
  if (line.unitAsk?.ask === 'quantity') answerInStockUnit(line, line.unitAsk.unit);
}

/** How many are in one: also a correction of what was said before, so the price goes back to the one for the whole box first. */
export function editPack(line: DraftLine, pack: number): void {
  if (line.said && !line.said.measure && line.rate !== null && !line.rateFromCatalog) {
    line.rate = perUnitMoney(line.rate * line.said.factor);
    delete line.rateFactor;
  }
  line.pack = pack;
  delete line.unitAsk;
}

export function editUnit(line: DraftLine, unit: string | null): void {
  if (line.unitAsk && unit) return answerInStockUnit(line, unit);
  if (line.said) line.quantity = line.said.quantity;
  delete line.said;
  delete line.pack;
  line.unit = unit;
}

function answerInStockUnit(line: DraftLine, unit: string): void {
  line.unit = unit;
  delete line.unitAsk;
  delete line.said;
  delete line.pack;
  // The price was given for the other unit.
  if (line.rate !== null && !line.rateFromCatalog && line.rateFactor === undefined) askRate(line, unit);
}

export function forgetUnits(line: DraftLine): void {
  if (line.said) {
    if (line.rate !== null && !line.rateFromCatalog && !line.said.measure) line.rate = perUnitMoney(line.rate * line.said.factor);
    if (!line.said.measure) delete line.rateFactor;
    line.quantity = line.said.quantity;
    line.unit = line.said.unit;
  } else delete line.rateFactor;
  delete line.said;
  delete line.stock;
  delete line.pack;
  delete line.unitAsk;
  delete line.needsExpiry;
}

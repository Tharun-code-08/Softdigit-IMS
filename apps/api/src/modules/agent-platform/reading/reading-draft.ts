import type { MatchedLine, MatchedReading, ReadingKind } from './reading.types';
import { editPack, editQuantity, editUnit, forgetUnits, stockQuantity } from './draft-units';
import { unitQuestion } from '@/modules/units/stock-unit';
import { saidExpiry } from '../ai/tools/said-values';
import { parseCondition, type ReturnCondition } from '@/modules/goods-issues/goods-issue-return-allocation';
import type { RecordFields } from './record-fields';

/**
 * A draft made from a reading: the lines of a note, ready to become a purchase order or new products once a person
 * approves. Everything here is pure (no database, no model): the draft is built in code from the stored reading, so
 * the figures are the ones the paper has and never pass through the chat model; edits are small named operations that
 * a person (in the review table) or the assistant (the `edit_draft` tool) applies; blockers say what must be fixed
 * before approval. The draft is the payload of an AgentTask and carries a `version` that every edit raises.
 */

export type DraftAction = 'purchase_order' | 'goods_receipt' | 'add_products' | 'sales_order' | 'quotation' | 'stocktake' | 'opening_stock' | 'price_change' | 'customer_return' | 'delivery_note' | 'supplier_return' | 'supplier_bill' | 'goods_issue' | 'gi_return';

/** Drafts for a customer, and for a supplier that must already be on file. */
export const isCustomerDoc = (action: DraftAction): boolean => isSale(action) || action === 'customer_return' || action === 'delivery_note';
export const isSupplierDoc = (action: DraftAction): boolean => action === 'supplier_return' || action === 'supplier_bill';
/** Drafts whose lines carry a quantity and no price (the price comes from the record they are made against). */
export const isQuantityOnly = (action: DraftAction): boolean => isStockFigure(action) || action === 'delivery_note' || action === 'supplier_return' || action === 'goods_issue' || action === 'gi_return';

/** Something the person has to pick for the whole draft: who approves a count, which record it is made against, why. */
export type DraftAsk = {
  field: 'approver' | 'document' | 'warehouse' | 'location' | 'reason';
  label: string;
  question: string;
  /** What to say when there is nothing to pick from. */
  none: string;
  options: DraftChoice[];
  chosen: DraftChoice | null;
};

/** Goods bought from a supplier: ordered, or received with no order. The price on a line is what is paid. */
export const isBuying = (action: DraftAction): boolean => action === 'purchase_order' || action === 'goods_receipt';
/** Drafts that change only products already in the shop. The others can add a new product along with the document. */
export const ownProductsOnly = (action: DraftAction): boolean => !isBuying(action) && !isSale(action) && action !== 'add_products';
/** Drafts whose lines are a quantity of each product, with no prices. */
export const isStockFigure = (action: DraftAction): boolean => action === 'stocktake' || action === 'opening_stock';

/** Drafts for a customer: the price on a line is what they pay. */
export const isSale = (action: DraftAction): boolean => action === 'sales_order' || action === 'quotation';

export type DraftParty = { id: string | null; name: string | null; phone: string | null; gstin: string | null; /** What the person wrote, when the name on file is another spelling. */ said?: string };

export type DraftDoubt = { fields: string[]; text: string };
export type DraftChoice = { id: string; label: string };

export type DraftLine = {
  /** The product was picked from close names by a second look: the person is asked to check it. */
  guessed?: boolean;
  /** A person said which product the name means: worth remembering once the draft is approved. */
  picked?: true;
  /** The line's number on the paper (crossed-out lines keep theirs). */
  index: number;
  /** The name shown (English). For a new product, the name it is created with. */
  name: string;
  /** The line as written, in its own script. */
  written: string;
  productId: string | null;
  label: string | null;
  /** Other products it may be (for "pick another"), best first. */
  suggestions: DraftChoice[];
  /** Create it as a new product when the draft is approved. */
  isNew: boolean;
  unit: string | null;
  quantity: number | null;
  /** Buying price for one unit (the PO rate; a new product's purchase price). */
  rate: number | null;
  /** The rate came from the product's own price, not from the paper. */
  rateFromCatalog: boolean;
  /** A customer return's line: the rate is what the chosen invoice sold it at. */
  rateFromBill?: boolean;
  /** Why this line's product cannot be changed from chat (filled by the service, which can look it up). */
  problem?: string | null;
  /** What it is now: the stock on hand (opening stock) or the selling price (price change). */
  was?: number | null;
  /** A goods issue's line in the product's own unit (400 g of a product kept in kg is 0.4 KG), and what is left once it is posted; null when it could not be worked out. */
  issue?: { quantity: number; unit: string; left: number | null } | null;
  /** An unused-stock return's line: what condition it came back in (GOOD, OPENED, DAMAGED, EXPIRED); null until the paper or the person says. */
  condition?: ReturnCondition | null;
  /** The goods issue the paper names for this line (any spelling of its number); empty means the latest issues of the product. */
  giRef?: string | null;
  /** An unused-stock return's line in the product's own unit, what is still out against its issues, and the stock once it is back; null when it could not be worked out. */
  back?: { quantity: number; unit: string; outstanding: number; after: number | null } | null;
  /** A sales order's line: what the warehouse has now, read when the draft is made and again after every change. Said, never a blocker: an order may be taken ahead of stock. */
  inStock?: number | null;
  /** As the person wrote it, when the line is now in the product's own unit ("500 g" of a product kept in KG). */
  said?: { quantity: number; unit: string | null; factor: number; measure: boolean };
  /** The line in the stock unit, when it is ordered in another unit of the product (2 BOX is 24 PCS). */
  stock?: { quantity: number; unit: string };
  /** How many stock units one of the written unit holds, when the person said so ("12 in a box"). */
  pack?: number;
  /** How many stock units `rate` is for, once it is known. */
  rateFactor?: number;
  /** The unit written is not one the product is known in: what to ask. */
  unitAsk?: { ask: 'pack' | 'quantity'; written: string; unit: string };
  /** Goods received: the batch and expiry the person gave, and whether the product cannot be received without one. */
  batch?: string | null;
  expiry?: string | null;
  needsExpiry?: boolean;
  /** A new product's selling price. */
  sellingPrice: number | null;
  removed: boolean;
  removedWhy: 'crossed_out' | 'by_person' | null;
  /** What the reading was not sure of; cleared when the person fixes or confirms the line. */
  doubts: DraftDoubt[];
};

export type ReadingDraft = {
  /** Marks a payload as a reading draft (the in-app card shows the review table for it). */
  reading: true;
  version: number;
  action: DraftAction;
  readingNumber: number;
  /** Made from a typed or spoken list, not a photo. */
  typed?: boolean;
  shop: { id: string; number: string; name: string };
  poDate: string;
  /** `create`: not on file, and approving adds them (a purchase order only). */
  supplier: { id: string | null; name: string | null; /** What the person wrote, when the supplier on file is spelt another way. */ said?: string; create?: boolean; phone?: string | null; gstin?: string | null };
  /** A product list: also record the paper's quantities as the new products' opening stock. */
  openingStock?: boolean;
  /** Who a sales order or quotation is for. With no id, they are added as a new customer when it is approved. */
  customer?: DraftParty;
  asks?: DraftAsk[];
  /** Something about the whole draft that stops it, found against the records. */
  problem?: string | null;
  /** The number written on the paper (a supplier's bill number). */
  reference?: string | null;
  remarks: string | null;
  /** A purchase order's payment terms, when the person chose them (the supplier's, else Net 30, otherwise). */
  paymentTerms?: string | null;
  lines: DraftLine[];
  /** Whether this person may add a line's product as a new one (their permission, when the draft was made; checked again on approval). */
  mayAddProducts?: boolean;
  /** Permissions the person needs besides the draft tool's own (checked again when approving). */
  requires: string[];
  /** What the company's field settings add to the records this creates, filled in at approval in the phone app. */
  recordFields?: RecordFields;
  /** A customer return's credit as the server works it out, once it is known what it is against. */
  credit?: { total: number; tax: number; noBill: boolean };
};

export type DraftBlocker = { line: number | null; text: string };

/** A person's (or the assistant's) change to a draft. */
export type DraftEdit =
  | { op: 'set'; line: number; field: 'quantity' | 'rate' | 'sellingPrice' | 'unit' | 'name' | 'condition' | 'giRef' | 'pack' | 'expiry'; value: number | string }
  | { op: 'remove'; line: number }
  | { op: 'restore'; line: number }
  | { op: 'use_product'; line: number; productId: string; label: string }
  | { op: 'make_new'; line: number; value: boolean }
  | { op: 'confirm'; line?: number }
  | { op: 'add_new_products' }
  | { op: 'selling_price_same_as_purchase' }
  | { op: 'record_opening_stock'; value: boolean }
  | { op: 'header'; field: 'date' | 'remarks' | 'supplier' | 'customer' | 'approver' | 'document' | 'warehouse' | 'location' | 'reason'; value: string };

export class DraftEditError extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'DraftEditError';
  }
}

/** A name written in Tamil is kept as written: the shop's own word for it, not our translation. */
const TAMIL = /\p{Script=Tamil}/u;

const PRICE_IS_SELLING: ReadonlySet<ReadingKind> = new Set(['PRODUCT_LIST', 'PRICE_LIST', 'SALES_ORDER']);
const MAX_SUGGESTIONS = 8;

const rupees = (n: number) => `₹${n.toLocaleString('en-IN', { maximumFractionDigits: 2 })}`;
const inUnit = (quantity: number | null, unit: string | null) => `${quantity ?? '?'}${unit ? ` ${unit}` : ''}`;
/** "10 KG", "500 g = 0.5 KG", "2 BOX (24 PCS)". */
const qtyText = (line: DraftLine) => `${line.said ? `${inUnit(line.said.quantity, line.said.unit)} = ` : ''}${inUnit(line.quantity, line.unit)}${line.stock ? ` (${inUnit(line.stock.quantity, line.stock.unit)})` : ''}`;
const FIELD_WORDS: Record<string, string> = { name: 'the name', quantity: 'the quantity', unit: 'the unit', rate: 'the rate', amount: 'the amount' };

function doubtsOf(line: MatchedLine): DraftDoubt[] {
  const out: DraftDoubt[] = [];
  for (const issue of line.issues) {
    if (issue.code === 'unclear') {
      const fields = issue.fields.filter((f) => f !== 'unit' && f !== 'amount');
      if (!fields.length) continue;
      const read = fields.map((f) => (f === 'quantity' ? line.quantity : f === 'rate' ? line.rate : f === 'name' ? line.english : null)).find((v) => v !== null && v !== undefined);
      out.push({ fields, text: `not sure of ${fields.map((f) => FIELD_WORDS[f]).join(' and ')}${read !== undefined && read !== null ? ` (read ${read})` : ''}` });
    } else if (issue.code === 'amount_mismatch') {
      out.push({ fields: ['quantity', 'rate', 'amount'], text: `quantity × rate is ${rupees(issue.expected)} but ${rupees(issue.written)} is written` });
    }
  }
  return out;
}

/**
 * What an unused-stock return slip writes against a line besides the product: the condition (G, O, D, E or a word) and the
 * goods issue it came from. The reading puts both in the line's note ("D | GI-00012"); the paper's header number is the
 * issue for every line that names none, when it is one.
 */
export function slipFields(note: string | null, headerReference: string | null): { condition: ReturnCondition | null; giRef: string | null } {
  const parts = (note ?? '').split(/[|;,\n]/).map((p) => p.trim()).filter(Boolean);
  const giRef = parts.map((p) => /\bGI[-\s]?[A-Z0-9-]*\d[A-Z0-9-]*/i.exec(p)?.[0]).find(Boolean) ?? (headerReference && /\bGI\b/i.test(headerReference) ? headerReference.trim().slice(0, 40) : null);
  const condition = parts.filter((p) => !/\bGI\b/i.test(p)).map(parseCondition).find(Boolean) ?? null;
  return { condition, giRef: giRef ? giRef.trim() : null };
}

export type BuildDraftInput = {
  action: DraftAction;
  matched: MatchedReading;
  readingNumber: number;
  shop: { id: string; number: string; name: string };
  today: string;
  /** Existing products' own prices and units, to fill a rate the paper does not have. */
  catalog: ReadonlyMap<string, { purchasePrice: number | null; sellingPrice?: number | null; uom: string | null }>;
  asks?: DraftAsk[];
  /** Override: the price on the paper is the selling price (default by kind). */
  priceIs?: 'selling' | 'purchase';
  supplierName?: string | null;
  customerName?: string | null;
  /** Unknown products on a PO are created with it (the person said so). */
  addNewProducts?: boolean;
  canCreateProducts: boolean;
  remarks?: string | null;
  paymentTerms?: string | null;
};

export function buildReadingDraft(input: BuildDraftInput): ReadingDraft {
  const { action, matched } = input;
  const priceIsSelling = (input.priceIs ?? (PRICE_IS_SELLING.has(matched.kind) ? 'selling' : 'purchase')) === 'selling';
  const lines: DraftLine[] = matched.lines.map((l) => {
    const known = l.match.productId ? input.catalog.get(l.match.productId) : undefined;
    const exists = Boolean(l.match.productId);
    const paperPrice = l.rate;
    const isNew = !exists && !ownProductsOnly(action) && (action === 'add_products' || Boolean(input.addNewProducts)) && input.canCreateProducts;
    let rate: number | null;
    let rateFromCatalog = false;
    let sellingPrice: number | null = null;
    if (isQuantityOnly(action)) {
      rate = null;
    } else if (action === 'price_change') {
      rate = null;
      sellingPrice = paperPrice;
    } else if (action === 'add_products') {
      rate = priceIsSelling ? null : paperPrice;
      sellingPrice = priceIsSelling ? paperPrice : null;
    } else if (action === 'supplier_bill') {
      // The receipt has the prices; the paper's only matter where they differ.
      rate = paperPrice;
    } else {
      const own = isSale(action) || action === 'customer_return' ? known?.sellingPrice : known?.purchasePrice;
      rate = paperPrice ?? own ?? null;
      rateFromCatalog = paperPrice === null && own != null;
    }
    return {
      index: l.index,
      name: TAMIL.test(l.written) ? l.written : l.english,
      written: l.written,
      productId: l.match.productId,
      label: l.match.label,
      ...(l.match.method === 'ai' ? { guessed: true } : {}),
      suggestions: l.match.suggestions.slice(0, MAX_SUGGESTIONS).map((s) => ({ id: s.id, label: s.label })),
      isNew,
      unit: l.unit ?? l.match.uom ?? known?.uom ?? null,
      quantity: l.quantity,
      rate,
      rateFromCatalog,
      sellingPrice,
      ...(action === 'gi_return' ? slipFields(l.note, matched.reference) : {}),
      removed: l.crossedOut,
      removedWhy: l.crossedOut ? 'crossed_out' : null,
      // Only the doubts about what this draft uses: a count has no prices, a price change no quantities.
      doubts: l.crossedOut
        ? []
        : doubtsOf(l).filter((d) => (isQuantityOnly(action) ? d.fields.includes('quantity') || d.fields.includes('name') : action === 'price_change' ? d.fields.includes('rate') || d.fields.includes('name') : true)),
    };
  });
  const supplierName = input.supplierName?.trim() || matched.supplier?.label || matched.party?.name || null;
  const customer: DraftParty | undefined = isCustomerDoc(action)
    ? {
        id: input.customerName ? null : matched.customer?.id ?? null,
        name: input.customerName?.trim() || matched.customer?.label || matched.party?.name || null,
        phone: input.customerName ? null : matched.party?.phone ?? null,
        gstin: input.customerName ? null : matched.party?.gstin ?? null,
      }
    : undefined;
  return {
    reading: true,
    version: 1,
    action,
    readingNumber: input.readingNumber,
    shop: input.shop,
    poDate: matched.date && matched.date <= input.today ? matched.date : input.today,
    supplier: !isBuying(action) && action !== 'add_products' && !isSupplierDoc(action) ? { id: null, name: null } : { id: input.supplierName ? null : matched.supplier?.id ?? null, name: supplierName, ...(isBuying(action) && !input.supplierName && matched.party?.role !== 'customer' ? supplierContacts(matched) : {}) },
    ...(customer ? { customer } : {}),
    ...(input.asks?.length ? { asks: input.asks } : {}),
    ...(matched.reference ? { reference: matched.reference.slice(0, 60) } : {}),
    remarks: input.remarks?.trim() || null,
    ...(input.paymentTerms?.trim() ? { paymentTerms: input.paymentTerms.trim() } : {}),
    lines,
    mayAddProducts: input.canCreateProducts,
    requires: action !== 'add_products' && lines.some((l) => l.isNew) ? ['product:write'] : [],
  };
}

/** What the paper says about the supplier beyond the name: kept for adding them. */
function supplierContacts(matched: MatchedReading): { phone?: string; gstin?: string } {
  const { phone, gstin } = matched.party ?? {};
  return { ...(phone ? { phone } : {}), ...(gstin ? { gstin } : {}) };
}

export const activeLines = (draft: ReadingDraft): DraftLine[] => draft.lines.filter((l) => !l.removed && !(draft.action === 'add_products' && l.productId && !l.isNew));

/** Lines of an "add products" draft that are already products and will be left as they are. */
export const existingLines = (draft: ReadingDraft): DraftLine[] => (draft.action === 'add_products' ? draft.lines.filter((l) => !l.removed && l.productId && !l.isNew) : []);

export function draftBlockers(draft: ReadingDraft): DraftBlocker[] {
  const out: DraftBlocker[] = [];
  const lines = activeLines(draft);
  if (lines.length === 0) out.push({ line: null, text: 'There is nothing left in the list to add.' });
  if (isBuying(draft.action) && !draft.supplier.name?.trim()) out.push({ line: null, text: 'Who is the supplier? The paper does not say.' });
  if (ownProductsOnly(draft.action)) return [...out, ...(draft.problem ? [{ line: null, text: draft.problem }] : []), ...partyBlockers(draft), ...askBlockers(draft), ...productBlockers(draft, lines)];
  if (isSale(draft.action) && !draft.customer?.name?.trim()) out.push({ line: null, text: 'Who is the customer? The paper does not say.' });
  for (const line of lines) {
    const at = (text: string) => out.push({ line: line.index, text: `Line ${line.index} (${line.name}): ${text}` });
    for (const doubt of line.doubts) at(doubt.text);
    if (!line.name.trim()) at('it has no name');
    if (line.unitAsk) at(unitQuestion(line.unitAsk));
    if (line.needsExpiry) at(`needs its expiry date, like “${line.index} expiry 12/2027”`);
    if (isBuying(draft.action)) {
      if (line.quantity === null || line.quantity <= 0) at('the quantity is missing');
      if (!line.productId && !line.isNew) at(notOnFile(draft, line));
      if (line.rate === null) at('the rate is missing');
    } else if (isSale(draft.action)) {
      if (line.quantity === null || line.quantity <= 0) at('the quantity is missing');
      if (!line.productId && !line.isNew) at(notOnFile(draft, line));
      if (line.rate === null) at('the price is missing');
    } else if (!line.productId) {
      if (line.sellingPrice === null) at('it needs a selling price');
    }
    if (line.isNew && line.sellingPrice === null && isBuying(draft.action)) at('a new product needs a selling price');
  }
  // Only new products ask anything here (where to store them).
  if (!ownProductsOnly(draft.action)) out.push(...unanswered(draft));
  return out;
}

/** What a line that matched no product needs, with the close ones by name. */
function notOnFile(draft: ReadingDraft, line: DraftLine): string {
  const ways = [
    ...(line.suggestions.length ? [`pick the right one (${line.suggestions.map((o) => o.label).join(', ')})`] : []),
    ...(!ownProductsOnly(draft.action) && draft.mayAddProducts !== false ? ['add it as a new product'] : []),
    'leave it out',
  ];
  return `not in your products: ${ways.length > 1 ? `${ways.slice(0, -1).join(', ')}, or ${ways.at(-1)}` : ways[0]}`;
}

function partyBlockers(draft: ReadingDraft): DraftBlocker[] {
  const side = isCustomerDoc(draft.action) ? ('customer' as const) : isSupplierDoc(draft.action) ? ('supplier' as const) : null;
  if (!side) return [];
  const party = side === 'customer' ? draft.customer : draft.supplier;
  if (!party?.name?.trim()) return [{ line: null, text: `Who is the ${side}? The paper does not say.` }];
  return party.id ? [] : [{ line: null, text: `"${party.name}" is not one of your ${side}s. Give the name as it is on file.` }];
}

function askBlockers(draft: ReadingDraft): DraftBlocker[] {
  // There is nothing to look for until the party is known, and the party's own blocker says so.
  if (partyBlockers(draft).length) return [];
  return unanswered(draft);
}

function unanswered(draft: ReadingDraft): DraftBlocker[] {
  return (draft.asks ?? []).filter((ask) => !ask.chosen).map((ask) => ({ line: null, text: ask.options.length ? `${ask.question} Choose one: ${ask.options.map((o) => o.label).join(', ')}` : ask.none }));
}

function productBlockers(draft: ReadingDraft, lines: DraftLine[]): DraftBlocker[] {
  const out: DraftBlocker[] = [];
  const seen = new Map<string, number>();
  for (const line of lines) {
    const at = (text: string) => out.push({ line: line.index, text: `Line ${line.index} (${line.name}): ${text}` });
    for (const doubt of line.doubts) at(doubt.text);
    if (draft.action === 'price_change') {
      if (line.sellingPrice === null) at('the new price is missing');
    } else if (line.quantity === null || line.quantity < 0 || (!isStockFigure(draft.action) && line.quantity === 0)) {
      at(draft.action === 'stocktake' ? 'the counted quantity is missing' : 'the quantity is missing');
    }
    if (line.unitAsk) at(unitQuestion(line.unitAsk));
    if (draft.action === 'customer_return' && line.rate === null) at('the price is missing');
    if (draft.action === 'gi_return' && !line.condition) at('what condition did it come back in: good, opened, damaged or expired?');
    if (!line.productId) {
      at(notOnFile(draft, line));
      continue;
    }
    if (line.problem) at(line.problem);
    const first = seen.get(line.productId);
    if (first !== undefined) at(`the same product as line ${first}: keep only one of them`);
    else seen.set(line.productId, line.index);
  }
  return out;
}

export function draftTotal(draft: ReadingDraft): number {
  return activeLines(draft).reduce((sum, l) => sum + (l.quantity !== null && l.rate !== null && !l.unitAsk ? l.quantity * l.rate : 0), 0);
}

const DRAFT_TITLE: Record<DraftAction, string> = { purchase_order: 'Purchase order', goods_receipt: 'Goods receipt', add_products: 'New products', sales_order: 'Sales order', quotation: 'Quotation', stocktake: 'Stock count', opening_stock: 'Opening stock', price_change: 'Price change', customer_return: 'Customer return', delivery_note: 'Delivery note', supplier_return: 'Supplier return', supplier_bill: 'Supplier bill', goods_issue: 'Goods issue', gi_return: 'Unused stock return' };
const APPROVE_WORDS: Record<DraftAction, string> = { purchase_order: 'create this PO', goods_receipt: 'record these goods as received', add_products: 'add these products', sales_order: 'create this sales order', quotation: 'create this quotation', stocktake: 'record this count and send it for approval', opening_stock: 'replace the stock of these products with these figures', price_change: 'change these selling prices', customer_return: 'create this customer return', delivery_note: 'create this delivery note', supplier_return: 'create this supplier return', supplier_bill: 'record this supplier bill', goods_issue: 'post this goods issue (the stock goes down at once)', gi_return: 'post this return (good stock goes back on the shelf, damaged or expired stock is written off)' };

/** A goods issue's line as the person checks it: what was written, what that is in the product's unit, and what is left after it. */
function issueText(line: DraftLine): string {
  const written = qtyText(line);
  const issue = line.issue;
  if (!issue) return written;
  const same = issue.quantity === line.quantity && (!line.unit || line.unit.toUpperCase() === issue.unit.toUpperCase());
  return `${same ? written : `${written} = ${issue.quantity} ${issue.unit}`}${issue.left !== null ? ` (${issue.left} ${issue.unit} left)` : ''}`;
}

const CONDITION_WORD: Record<ReturnCondition, string> = { GOOD: 'good', OPENED: 'opened, usable', DAMAGED: 'damaged', EXPIRED: 'expired' };

/** An unused-stock return's line as the person checks it: what was written, in the product's unit, in what condition, and where the stock ends up. */
function returnText(line: DraftLine): string {
  const written = qtyText(line);
  const back = line.back;
  const same = !back || (back.quantity === line.quantity && (!line.unit || line.unit.toUpperCase() === back.unit.toUpperCase()));
  const amount = back && !same ? `${written} = ${back.quantity} ${back.unit}` : written;
  const where = !line.condition ? '' : line.condition === 'DAMAGED' || line.condition === 'EXPIRED' ? ' (to damaged stock, not sellable)' : back?.after != null ? ` (stock becomes ${back.after} ${back.unit})` : '';
  return `${amount}, ${line.condition ? CONDITION_WORD[line.condition] : 'condition?'}${where}${line.giRef ? `, on ${line.giRef}` : ''}`;
}

/** What the warehouse has for a sales order's line: how much, and a warning when the order asks for more. Nothing for any other document. */
function stockNote(draft: ReadingDraft, line: DraftLine): string {
  if (draft.action !== 'sales_order' || !line.productId || line.inStock === undefined || line.inStock === null) return '';
  const have = Math.round(line.inStock * 10_000) / 10_000;
  if (line.quantity !== null && stockQuantity(line) > have) return have > 0 ? ` ⚠️ only ${have} in stock` : ' ⚠️ none in stock';
  return ` (in stock: ${have})`;
}

/** The draft as the person approves it: short, with every line and what still has to be fixed. */
export function draftSummary(draft: ReadingDraft): string {
  const out: string[] = [];
  const sale = isSale(draft.action);
  const po = isBuying(draft.action) || sale;
  out.push(`📝 *${DRAFT_TITLE[draft.action]} draft*${draft.typed ? '' : ` (from photo reading #${draft.readingNumber})`}`);
  // Prices are the same in every shop. An order, a receipt and a product list name their shop further down.
  if (ownProductsOnly(draft.action) && draft.action !== 'price_change') out.push(`Warehouse: ${draft.shop.name}`);
  if (isCustomerDoc(draft.action) && !sale) out.push(`Customer: ${draft.customer?.name ?? '(not given)'}`);
  if (isSupplierDoc(draft.action)) out.push(`Supplier: ${draft.supplier.name ?? '(not given)'}`);
  for (const ask of draft.asks ?? []) out.push(`${ask.label}: ${ask.chosen?.label ?? '(not chosen)'}`);
  // A product list says where it goes too, unless that is one of its questions.
  const asksWarehouse = draft.asks?.some((a) => a.field === 'warehouse');
  if (draft.action === 'add_products' && !asksWarehouse) out.push(`Warehouse: ${draft.shop.name}`);
  if (po) {
    if (sale) out.push(`Customer: ${draft.customer?.name ?? '(not given)'}${draft.customer?.name ? (draft.customer.id ? (draft.customer.said ? ` (on file; you wrote “${draft.customer.said}”)` : ' (on file)') : ' (new: added when you approve)') : ''}`);
    else out.push(`Supplier: ${draft.supplier.name ?? '(not given)'}${draft.supplier.name ? (draft.supplier.id ? (draft.supplier.said ? ` (on file; you wrote “${draft.supplier.said}”)` : ' (on file)') : draft.supplier.create ? ' (new: added when you approve)' : ' (not on file; the order carries this name)') : ''}`);
    if (!asksWarehouse) out.push(`Warehouse: ${draft.shop.name}`);
    out.push(`Date: ${draft.poDate}`);
  }
  for (const line of draft.lines) {
    if (line.removed) {
      out.push(`${line.index}. (left out${line.removedWhy === 'crossed_out' ? ': crossed out on the paper' : ''}) ${line.name}`);
      continue;
    }
    if (draft.action === 'delivery_note' || draft.action === 'supplier_return') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — ${qtyText(line)}`);
    } else if (draft.action === 'customer_return' || draft.action === 'supplier_bill') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — ${qtyText(line)}${line.rate !== null ? ` × ${rupees(line.rate)}` : ''}`);
    } else if (draft.action === 'gi_return') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — ${returnText(line)}`);
    } else if (draft.action === 'goods_issue') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — ${issueText(line)}`);
    } else if (draft.action === 'stocktake') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — counted ${qtyText(line)}`);
    } else if (draft.action === 'opening_stock') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — ${line.was != null ? `now ${line.was}, ` : ''}becomes ${qtyText(line)}`);
    } else if (draft.action === 'price_change') {
      out.push(`${line.index}. ${line.label ?? line.name}${line.productId ? '' : ' (not in your products)'} — ${line.was != null ? `now ${rupees(line.was)}, ` : ''}becomes ${line.sellingPrice !== null ? rupees(line.sellingPrice) : '?'}`);
    } else if (po) {
      // What a box costs is not known while nobody has said what is in it.
      const money = line.unitAsk && line.rateFromCatalog ? '' : line.quantity !== null && line.rate !== null ? ` × ${rupees(line.rate)} = ${rupees(line.quantity * line.rate)}` : line.rate !== null ? ` × ${rupees(line.rate)}` : '';
      const state = line.isNew ? ' (new product)' : line.productId ? '' : ' (not in your products)';
      out.push(`${line.index}. ${line.label ?? line.name}${state} — ${qtyText(line)}${money}${line.rateFromCatalog && !line.unitAsk ? ' (your price)' : ''}${line.batch ? `, batch ${line.batch}` : ''}${line.expiry ? `, expires ${line.expiry}` : ''}${stockNote(draft, line)}`);
    } else if (line.productId && !line.isNew) {
      out.push(`${line.index}. ${line.label ?? line.name} — already in your products, left as it is`);
    } else {
      const prices = [line.sellingPrice !== null ? `selling ${rupees(line.sellingPrice)}` : 'selling price needed', line.rate !== null ? `buying ${rupees(line.rate)}` : null].filter(Boolean).join(', ');
      const stock = draft.openingStock && line.quantity ? `, opening stock ${line.quantity}` : '';
      out.push(`${line.index}. ${line.name}${line.unit ? ` (${line.unit})` : ''} — ${prices}${stock}`);
    }
  }
  if (po) out.push(`Total: ${rupees(draftTotal(draft))}`);
  const credit = draft.credit;
  if (credit) out.push(`Credit: ${rupees(credit.total)}${credit.noBill ? ' (no bill, so no GST is reversed)' : credit.tax > 0 ? `, of which GST ${rupees(credit.tax)}` : ''}`);
  const guessed = activeLines(draft).filter((l) => l.guessed);
  if (guessed.length) out.push('', 'Closest matches, please check:', ...guessed.map((l) => `• line ${l.index}: "${l.written}" read as ${l.label}`));
  if (draft.action === 'add_products' && !draft.openingStock && activeLines(draft).some((l) => l.quantity)) {
    out.push('', 'The quantities are not recorded as stock. Say "record opening stock" to add them.');
  }
  if (draft.paymentTerms && draft.action === 'purchase_order') out.push(`Payment terms: ${draft.paymentTerms}`);
  if (draft.remarks) out.push(`Remarks: ${draft.remarks}`);
  const blockers = draftBlockers(draft);
  if (blockers.length) {
    out.push('', '⚠️ Fix these before approving:', ...blockers.map((b) => `• ${b.text}`));
  } else {
    out.push('', `Reply *approve* to ${APPROVE_WORDS[draft.action]}, *cancel* to discard, or tell me what to change.`);
  }
  return out.join('\n');
}

const lineOf = (draft: ReadingDraft, n: number): DraftLine => {
  const line = draft.lines.find((l) => l.index === n);
  if (!line) throw new DraftEditError(`There is no line ${n} in this list.`);
  return line;
};

const positive = (value: unknown, what: string, allowZero = false): number => {
  const n = typeof value === 'number' ? value : Number(String(value).replace(/[₹,\s]/g, ''));
  if (!Number.isFinite(n) || n < 0 || (!allowZero && n === 0)) throw new DraftEditError(`${what} must be ${allowZero ? 'zero or more' : 'more than zero'}.`);
  return Math.round(n * 10_000) / 10_000;
};

function choose(draft: ReadingDraft, field: DraftAsk['field'], said: string): void {
  const ask = draft.asks?.find((a) => a.field === field);
  if (!ask) throw new DraftEditError(field === 'approver' ? 'Only a stock count has an approver.' : 'This draft does not ask for that.');
  const all = ask.options;
  // "SO-12" is SO-00012: a document number is typed without its zeros.
  const plain = (text: string) => text.trim().toLowerCase().replace(/\d+/g, (n) => String(Number(n)));
  const want = said.trim().toLowerCase();
  let exact = all.filter((a) => a.id === said.trim() || a.label.toLowerCase() === want);
  if (!exact.length && field === 'document' && /\d/.test(want)) exact = all.filter((a) => plain(a.label.split(' (')[0]!) === plain(want) || plain(a.label.split(' (')[0]!).endsWith(`-${plain(want)}`));
  const near = exact.length ? exact : want.length >= 2 ? all.filter((a) => a.label.toLowerCase().includes(want)) : [];
  if (near.length !== 1) throw new DraftEditError(all.length ? `Choose the ${ask.label.toLowerCase()} from: ${all.map((a) => a.label).join(', ')}.` : ask.none);
  ask.chosen = near[0]!;
}

const ONLY_OWN = 'This list can only use products already in your shop. Add the product first, or leave the line out.';

/** Applies edits to a copy of the draft and raises its version. Throws DraftEditError for a change that makes no sense. */
export function applyDraftEdits(draft: ReadingDraft, edits: DraftEdit[], today: string): ReadingDraft {
  if (!edits.length) throw new DraftEditError('There was nothing to change.');
  const next: ReadingDraft = JSON.parse(JSON.stringify(draft));
  const clearDoubts = (line: DraftLine, field: string) => {
    line.doubts = line.doubts.filter((d) => !d.fields.includes(field));
  };
  for (const edit of edits) {
    switch (edit.op) {
      case 'set': {
        const line = lineOf(next, edit.line);
        if (edit.field === 'quantity') editQuantity(line, positive(edit.value, 'The quantity', isStockFigure(next.action)));
        else if (edit.field === 'pack') {
          editPack(line, positive(edit.value, 'The number in one'));
        } else if (edit.field === 'expiry') {
          if (next.action !== 'goods_receipt') throw new DraftEditError('Only goods received have an expiry date here.');
          const expiry = saidExpiry(String(edit.value));
          if (!expiry) throw new DraftEditError('The expiry date must be a date, like 31/12/2027 or 12/2027.');
          line.expiry = expiry;
          delete line.needsExpiry;
        }
        else if (edit.field === 'rate') {
          line.rate = positive(edit.value, 'The rate', true);
          line.rateFromCatalog = false;
          delete line.rateFromBill;
        } else if (edit.field === 'sellingPrice') line.sellingPrice = positive(edit.value, 'The selling price', true);
        else if (edit.field === 'unit') editUnit(line, String(edit.value).trim().slice(0, 20) || null);
        else if (edit.field === 'condition') {
          const condition = parseCondition(String(edit.value));
          if (!condition) throw new DraftEditError('The condition must be good, opened, damaged or expired.');
          if (next.action !== 'gi_return') throw new DraftEditError('Only an unused stock return has a condition.');
          line.condition = condition;
        } else if (edit.field === 'giRef') {
          if (next.action !== 'gi_return') throw new DraftEditError('Only an unused stock return names a goods issue.');
          line.giRef = String(edit.value).trim().slice(0, 40) || null;
        }
        else {
          const name = String(edit.value).trim().slice(0, 200);
          if (!name) throw new DraftEditError('The name cannot be empty.');
          line.name = name;
        }
        // A figure the person typed is no longer in doubt.
        clearDoubts(line, edit.field);
        if (edit.field === 'quantity' || edit.field === 'rate') clearDoubts(line, 'amount');
        break;
      }
      case 'remove': {
        const line = lineOf(next, edit.line);
        line.removed = true;
        line.removedWhy = 'by_person';
        break;
      }
      case 'restore': {
        const line = lineOf(next, edit.line);
        line.removed = false;
        line.removedWhy = null;
        break;
      }
      case 'use_product': {
        const line = lineOf(next, edit.line);
        // Said by the person about a name the shop did not know (or only guessed): worth remembering. A change of mind about a known one is not.
        if (!line.productId || line.guessed) line.picked = true;
        if (line.productId !== edit.productId) {
          // A price read off a bill is the old product's. Dropped before the units are, so it is not rescaled and kept.
          if (line.rateFromBill) {
            line.rate = null;
            delete line.rateFromBill;
          }
          forgetUnits(line);
        }
        line.productId = edit.productId;
        line.label = edit.label;
        delete line.guessed;
        // What is known about the product picked before is filled in again by whoever applies the edit.
        delete line.problem;
        delete line.was;
        line.isNew = false;
        clearDoubts(line, 'name');
        break;
      }
      case 'make_new': {
        const line = lineOf(next, edit.line);
        if (edit.value && ownProductsOnly(next.action)) throw new DraftEditError(ONLY_OWN);
        if (edit.value && line.productId && next.action !== 'add_products') throw new DraftEditError(`Line ${line.index} is already in your products.`);
        line.isNew = edit.value;
        if (edit.value) {
          line.productId = null;
          // What a customer pays is the price of the new product too.
          if (isSale(next.action) && line.sellingPrice === null) line.sellingPrice = line.rate;
        }
        break;
      }
      case 'confirm': {
        for (const line of edit.line === undefined ? next.lines : [lineOf(next, edit.line)]) line.doubts = [];
        break;
      }
      case 'add_new_products': {
        if (ownProductsOnly(next.action)) throw new DraftEditError(ONLY_OWN);
        for (const line of next.lines) if (!line.removed && !line.productId) line.isNew = true;
        break;
      }
      case 'selling_price_same_as_purchase': {
        for (const line of next.lines) if (!line.removed && line.isNew && line.sellingPrice === null && line.rate !== null) line.sellingPrice = line.rate;
        break;
      }
      case 'record_opening_stock': {
        if (next.action !== 'add_products') throw new DraftEditError('Only a product list can record opening stock.');
        next.openingStock = edit.value;
        break;
      }
      case 'header': {
        if (edit.field === 'date') {
          if (!/^\d{4}-\d{2}-\d{2}$/.test(edit.value)) throw new DraftEditError('The date must be written as YYYY-MM-DD.');
          if (edit.value > today) throw new DraftEditError('The date cannot be in the future.');
          next.poDate = edit.value;
        } else if (edit.field === 'supplier') {
          if (isCustomerDoc(next.action)) throw new DraftEditError('This draft is for a customer, not a supplier.');
          const name = edit.value.trim().slice(0, 200);
          if (!name) throw new DraftEditError('The supplier name cannot be empty.');
          // Another name is another supplier: what the paper said about the first one does not go with it.
          if (next.supplier.name !== name) next.supplier = { id: null, name };
        } else if (edit.field === 'approver' || edit.field === 'document' || edit.field === 'warehouse' || edit.field === 'location' || edit.field === 'reason') {
          choose(next, edit.field, edit.value);
        } else if (edit.field === 'customer') {
          if (!isCustomerDoc(next.action)) throw new DraftEditError('This draft has no customer.');
          const name = edit.value.trim().slice(0, 150);
          if (!name) throw new DraftEditError('The customer name cannot be empty.');
          if (next.customer?.name !== name) next.customer = { id: null, name, phone: null, gstin: null };
        } else next.remarks = edit.value.trim().slice(0, 500) || null;
        break;
      }
    }
  }
  next.requires = next.action !== 'add_products' && next.lines.some((l) => !l.removed && l.isNew) ? ['product:write'] : [];
  next.version = draft.version + 1;
  return next;
}

/** Edits from untrusted input (the assistant's tool call, or the review table's request): only known shapes pass. */
export function parseDraftEdits(raw: unknown): DraftEdit[] {
  if (!Array.isArray(raw) || raw.length === 0) throw new DraftEditError('Send at least one change.');
  if (raw.length > 100) throw new DraftEditError('Too many changes at once.');
  return raw.map((item): DraftEdit => {
    if (!item || typeof item !== 'object') throw new DraftEditError('A change was not understood.');
    const e = item as Record<string, unknown>;
    const line = () => {
      const n = Number(e.line);
      if (!Number.isInteger(n) || n < 1) throw new DraftEditError('A change needs a line number.');
      return n;
    };
    switch (e.op) {
      case 'set': {
        const field = String(e.field);
        if (!['quantity', 'rate', 'sellingPrice', 'unit', 'name', 'condition', 'giRef', 'pack', 'expiry'].includes(field)) throw new DraftEditError(`"${field}" cannot be changed.`);
        if (typeof e.value !== 'number' && typeof e.value !== 'string') throw new DraftEditError('A change needs a value.');
        return { op: 'set', line: line(), field: field as 'quantity', value: e.value };
      }
      case 'remove':
        return { op: 'remove', line: line() };
      case 'restore':
        return { op: 'restore', line: line() };
      case 'use_product':
        if (typeof e.productId !== 'string' || !e.productId) throw new DraftEditError('Pick a product.');
        return { op: 'use_product', line: line(), productId: e.productId, label: typeof e.label === 'string' ? e.label.slice(0, 200) : '' };
      case 'make_new':
        return { op: 'make_new', line: line(), value: e.value !== false };
      case 'confirm':
        return e.line === undefined || e.line === null ? { op: 'confirm' } : { op: 'confirm', line: line() };
      case 'add_new_products':
        return { op: 'add_new_products' };
      case 'record_opening_stock':
        return { op: e.op, value: e.value !== false };
      case 'selling_price_same_as_purchase':
        return { op: 'selling_price_same_as_purchase' };
      case 'header': {
        const field = String(e.field);
        if (field !== 'date' && field !== 'remarks' && field !== 'supplier' && field !== 'customer' && field !== 'approver' && field !== 'document' && field !== 'warehouse' && field !== 'location' && field !== 'reason') throw new DraftEditError(`"${field}" cannot be changed.`);
        return { op: 'header', field, value: String(e.value ?? '') };
      }
      default:
        throw new DraftEditError('A change was not understood.');
    }
  });
}

/** The draft in the shape the review table needs: its lines, what blocks approval, and the figures. */
export function draftView(draft: ReadingDraft) {
  return {
    version: draft.version,
    action: draft.action,
    readingNumber: draft.readingNumber,
    supplier: draft.supplier.name,
    supplierOnFile: Boolean(draft.supplier.id),
    supplierIsNew: Boolean(draft.supplier.create && !draft.supplier.id),
    ...(draft.action === 'add_products' ? { openingStock: Boolean(draft.openingStock) } : {}),
    customer: draft.customer?.name ?? null,
    customerOnFile: Boolean(draft.customer?.id),
    // For choosing the customer among those of the shop the document is for.
    shopId: draft.shop.id,
    asks: draft.asks ?? [],
    warehouse: draft.shop.name,
    date: draft.poDate,
    remarks: draft.remarks,
    total: draft.credit?.total ?? (isBuying(draft.action) || isSale(draft.action) || draft.action === 'customer_return' ? draftTotal(draft) : null),
    lines: draft.lines,
    blockers: draftBlockers(draft),
  };
}

export type DraftView = ReturnType<typeof draftView>;

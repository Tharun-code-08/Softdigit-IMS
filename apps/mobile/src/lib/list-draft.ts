/**
 * The line-by-line check of a list made from a photo, a file or words: the server's shapes and what each kind of list
 * asks for. Every change goes to the server, which matches, prices and totals it; nothing is worked out here.
 * No React Native imports: tested in list-draft.test.ts.
 */

export type DraftChoice = { id: string; label: string };

export type DraftCondition = 'GOOD' | 'OPENED' | 'DAMAGED' | 'EXPIRED';

export type DraftLine = {
  /** The line's number on the paper, used to say which line a change is for. */
  index: number;
  name: string;
  /** The line as written on the paper. */
  written: string;
  productId: string | null;
  label: string | null;
  suggestions: DraftChoice[];
  isNew: boolean;
  /** The product was picked from close names: the person is asked to check it. */
  guessed?: boolean;
  unit: string | null;
  quantity: number | null;
  rate: number | null;
  rateFromCatalog?: boolean;
  sellingPrice: number | null;
  /** What it is now: the stock on hand, or the selling price. */
  was?: number | null;
  inStock?: number | null;
  condition?: DraftCondition | null;
  giRef?: string | null;
  pack?: number;
  /** The unit written is not one the product is known in: what to ask. */
  unitAsk?: { ask: 'pack' | 'quantity'; written: string; unit: string };
  expiry?: string | null;
  needsExpiry?: boolean;
  removed: boolean;
  removedWhy?: 'crossed_out' | 'by_person' | null;
  doubts: { fields: string[]; text: string }[];
};

/** A question about the whole list, answered by picking one. */
export type DraftAsk = {
  field: 'approver' | 'document' | 'warehouse' | 'location' | 'reason';
  label: string;
  question: string;
  /** What to say when there is nothing to pick from. */
  none: string;
  options: DraftChoice[];
  chosen: DraftChoice | null;
};

export type DraftView = {
  version: number;
  action: string;
  readingNumber: number | null;
  supplier: string | null;
  supplierOnFile?: boolean;
  supplierIsNew?: boolean;
  openingStock?: boolean;
  customer: string | null;
  customerOnFile?: boolean;
  /** The shop the document is made in: the customer is chosen among its own. */
  shopId?: string;
  asks?: DraftAsk[];
  warehouse: string | null;
  date: string | null;
  remarks: string | null;
  total: number | null;
  lines: DraftLine[];
  blockers: { line: number | null; text: string }[];
};

export type LineField = 'quantity' | 'rate' | 'sellingPrice' | 'unit' | 'name' | 'condition' | 'giRef' | 'pack' | 'expiry';

export type HeaderField = 'date' | 'remarks' | 'supplier' | 'customer' | DraftAsk['field'];

export type ListEdit =
  | { op: 'set'; line: number; field: LineField; value: number | string }
  | { op: 'remove'; line: number }
  | { op: 'restore'; line: number }
  | { op: 'use_product'; line: number; productId: string; label: string }
  | { op: 'make_new'; line: number; value: boolean }
  | { op: 'confirm'; line?: number }
  | { op: 'add_new_products' }
  | { op: 'selling_price_same_as_purchase' }
  | { op: 'record_opening_stock'; value: boolean }
  | { op: 'header'; field: HeaderField; value: string };

const BUYING = new Set(['purchase_order', 'goods_receipt']);
const ORDERS = new Set(['sales_order', 'quotation']);
const FOR_CUSTOMER = new Set(['sales_order', 'quotation', 'customer_return', 'delivery_note']);
const FOR_SUPPLIER = new Set(['purchase_order', 'goods_receipt', 'supplier_return', 'supplier_bill']);
/** Lists that are quantities of products, with no prices. */
const QUANTITY_ONLY = new Set(['stocktake', 'opening_stock', 'delivery_note', 'supplier_return', 'goods_issue', 'gi_return']);
const DATED = new Set(['purchase_order', 'goods_receipt', 'sales_order', 'quotation', 'customer_return', 'supplier_bill']);

export type ReviewShape = {
  party: 'supplier' | 'customer' | null;
  hasDate: boolean;
  /** An unknown name can become a new product along with this list. */
  mayAddNew: boolean;
  quantity: boolean;
  rate: boolean;
  /** The selling price is what changes, or what a new product needs. */
  sellingPrice: 'always' | 'new-product' | 'never';
  expiry: boolean;
  condition: boolean;
  /** A new-products list: the quantities can be kept as opening stock. */
  openingStock: boolean;
};

export function reviewShape(action: string): ReviewShape {
  const products = action === 'add_products';
  const price = action === 'price_change';
  const mayAddNew = BUYING.has(action) || ORDERS.has(action) || products;
  return {
    party: FOR_CUSTOMER.has(action) ? 'customer' : FOR_SUPPLIER.has(action) ? 'supplier' : null,
    hasDate: DATED.has(action),
    mayAddNew,
    quantity: !price,
    rate: !price && !QUANTITY_ONLY.has(action),
    sellingPrice: price ? 'always' : BUYING.has(action) || products ? 'new-product' : 'never',
    expiry: action === 'goods_receipt',
    condition: action === 'gi_return',
    openingStock: products,
  };
}

export const CONDITIONS: { value: DraftCondition; label: string }[] = [
  { value: 'GOOD', label: 'Good' },
  { value: 'OPENED', label: 'Opened' },
  { value: 'DAMAGED', label: 'Damaged' },
  { value: 'EXPIRED', label: 'Expired' },
];

export const activeLines = (view: Pick<DraftView, 'lines'>): DraftLine[] => view.lines.filter((line) => !line.removed);

export const removedLines = (view: Pick<DraftView, 'lines'>): Set<number> => new Set(view.lines.filter((line) => line.removed).map((line) => line.index));

/** Lists that do not name their shop in the summary of an older server. A draft keeps the summary that it was made with. */
const SHOP_LEFT_OUT = new Set(['supplier_bill', 'delivery_note', 'customer_return', 'supplier_return']);

/** The shop that a list goes to, where its summary does not say it. */
export const shopLeftOut = ({ action, warehouse }: Pick<DraftView, 'action' | 'warehouse'>, summary: string): string | null =>
  SHOP_LEFT_OUT.has(action) && !/^Warehouse: /m.test(summary) ? warehouse : null;

/** What is wrong with one line, without the "Line 3 (name):" the server puts in front. */
export function lineBlockers(view: Pick<DraftView, 'blockers'>, line: Pick<DraftLine, 'index' | 'name'>): string[] {
  const prefix = `Line ${line.index} (${line.name}): `;
  return view.blockers.filter((b) => b.line === line.index).map((b) => (b.text.startsWith(prefix) ? b.text.slice(prefix.length) : b.text));
}

/** Blockers that belong to no one line. */
export const headBlockers = (view: Pick<DraftView, 'blockers'>): string[] => view.blockers.filter((b) => b.line === null).map((b) => b.text);

/** A number typed into a line, or null when it is not one. Commas and the rupee sign are let through. */
export function typedNumber(text: string): number | null {
  const plain = text.replace(/[₹,\s]/g, '');
  if (!/^\d*\.?\d+$|^\d+\.$/.test(plain)) return null;
  const n = Number(plain);
  return Number.isFinite(n) ? n : null;
}

/** The change a typed box makes, or null when it holds nothing new or nothing usable. */
export function setEdit(line: DraftLine, field: LineField, text: string): ListEdit | null {
  const value = text.trim();
  // The goods issue number may be left out, so clearing it is a change too.
  if (!value && field !== 'giRef') return null;
  const numeric = field === 'quantity' || field === 'rate' || field === 'sellingPrice' || field === 'pack';
  if (!numeric) {
    const before = field === 'unit' ? line.unit : field === 'name' ? line.name : field === 'giRef' ? line.giRef : field === 'expiry' ? line.expiry : line.condition;
    return value === (before ?? '') ? null : { op: 'set', line: line.index, field, value };
  }
  const n = typedNumber(value);
  if (n === null) return null;
  const before = field === 'quantity' ? line.quantity : field === 'rate' ? line.rate : field === 'sellingPrice' ? line.sellingPrice : (line.pack ?? null);
  return n === before ? null : { op: 'set', line: line.index, field, value: n };
}

/** The buttons that change the whole list, when there is something for them to do. */
export function listWideEdits(view: Pick<DraftView, 'action' | 'lines'>, mayAddProducts: boolean): { addAll: boolean; samePrice: boolean } {
  const shape = reviewShape(view.action);
  const lines = activeLines(view);
  return {
    addAll: shape.mayAddNew && mayAddProducts && lines.some((l) => !l.productId && !l.isNew),
    samePrice: shape.sellingPrice === 'new-product' && lines.some((l) => l.isNew && l.sellingPrice === null && l.rate !== null),
  };
}

/** A line asks for a look: a doubtful figure, a guessed product, or something that stops the approval. */
export function needsLook(view: Pick<DraftView, 'blockers'>, line: DraftLine): boolean {
  return !line.removed && (line.doubts.length > 0 || !!line.guessed || view.blockers.some((b) => b.line === line.index));
}

export const linesToCheck = (view: DraftView): number => view.lines.filter((line) => needsLook(view, line)).length;

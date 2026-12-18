import { poOrderTotals } from '@/common/pdf/po-document-defaults';
import { MAX_ITEM_SCREENS } from '../item-chain';
import { OTHER_SUPPLIER_V2, PAYMENT_TERMS_OPTIONS } from './purchase-order-v2.flow';

/**
 * What each step of the live purchase order form may contain, and the words it shows. Pure and database-free, tested in
 * purchase-order-v2.state.spec.ts. Nothing here is trusted from the phone: every value is checked against what the form
 * offered, and the amounts are worked out here, never taken from the form.
 */
export type FlowLine = { productId: string; label: string; uom: string; quantity: number; rate: number; taxPercent: number };

export type FlowOrder = {
  supplier: { kind: 'listed'; id: string } | { kind: 'typed'; name: string };
  warehouseId: string;
  poDate: string;
  paymentTerms: string;
  remarks: string;
};

/** What the server keeps in the form's session: what it offered, the order so far, and its lines. */
export type PoFlowContext = {
  offered: { suppliers: string[]; warehouses: string[]; products: string[] };
  order?: FlowOrder;
  lines: FlowLine[];
};

/** An order of this many lines is as long as the single-screen form's items box ever took. */
export const MAX_LINES = MAX_ITEM_SCREENS;
const MAX_QUANTITY = 999_999_999;
const MAX_RATE = 99_999_999;
/** A TextBody holds 4096 characters; the list shows the latest lines and says how many came before. */
const SHOWN_LINES = 25;

const str = (value: unknown): string => (typeof value === 'string' ? value.trim() : '');

/** A plain number from what was typed ("1,250.50" or "12"), or null; never a negative, an exponent or more than 3 decimals. */
export function readNumber(value: unknown, decimals = 3): number | null {
  const text = str(value).replace(/,/g, '');
  if (!text || !/^\d+(\.\d+)?$/.test(text)) return null;
  const n = Number(text);
  if (!Number.isFinite(n)) return null;
  return Math.round(n * 10 ** decimals) / 10 ** decimals === n ? n : null;
}

export type Step<T> = { ok: true; value: T } | { ok: false; problem: string };

/** The first screen's answer: who it is from, where it goes, when, and the terms. `today` is YYYY-MM-DD. */
export function readOrderStep(form: Record<string, unknown>, offered: PoFlowContext['offered'], today: string): Step<FlowOrder> {
  const supplierChoice = str(form.supplier);
  let supplier: FlowOrder['supplier'];
  if (supplierChoice === OTHER_SUPPLIER_V2.id) {
    const name = str(form.supplier_name);
    if (!name) return { ok: false, problem: 'Type the new supplier’s name, or choose one from the list.' };
    if (name.length > 120) return { ok: false, problem: 'The supplier name is too long (at most 120 characters).' };
    supplier = { kind: 'typed', name };
  } else if (offered.suppliers.includes(supplierChoice)) {
    supplier = { kind: 'listed', id: supplierChoice };
  } else {
    return { ok: false, problem: 'Choose the supplier from the list.' };
  }
  const warehouseId = str(form.warehouse);
  if (!offered.warehouses.includes(warehouseId)) return { ok: false, problem: 'Choose the warehouse from the list.' };
  const poDate = str(form.po_date);
  if (!/^\d{4}-\d{2}-\d{2}$/.test(poDate) || Number.isNaN(Date.parse(poDate))) return { ok: false, problem: 'Choose the PO date.' };
  if (poDate > today) return { ok: false, problem: 'The PO date cannot be in the future.' };
  const paymentTerms = str(form.payment_terms);
  if (!PAYMENT_TERMS_OPTIONS.some((t) => t.id === paymentTerms)) return { ok: false, problem: 'Choose the payment terms from the list.' };
  const remarks = str(form.remarks);
  if (remarks.length > 120) return { ok: false, problem: 'The remarks are too long (at most 120 characters).' };
  return { ok: true, value: { supplier, warehouseId, poDate, paymentTerms, remarks } };
}

/** The items screen's answer: what to do next, and the item (a product from the list or typed, a quantity, a rate) when there is one. */
export type ItemItem = { productId: string; term: string; quantity: number; rate: number | null };
export type ItemsStep = { action: 'review'; item: null } | { action: 'add' | 'review'; item: ItemItem };

/**
 * The items screen's answer. A product is the one chosen from the list or, when something is typed, the one that typing stands for
 * (the endpoint looks it up: `term`). `rate: null` means "the product's usual price". "Review" with nothing filled in goes straight
 * to the review.
 */
export function readItemsStep(form: Record<string, unknown>, offeredProducts: string[]): Step<ItemsStep> {
  const next = str(form.next);
  if (next !== 'add' && next !== 'review') return { ok: false, problem: 'Choose what to do next.' };

  const term = str(form.search).slice(0, 60);
  const productId = str(form.product);
  const typedQuantity = str(form.quantity);
  const anyItem = Boolean(productId || term || typedQuantity || str(form.rate));
  if (next === 'review' && !anyItem) return { ok: true, value: { action: 'review', item: null } };

  if (!productId && !term) return { ok: false, problem: 'Choose the product, or type its code or name.' };
  if (!term && !offeredProducts.includes(productId)) return { ok: false, problem: 'That product is not in the list. Type its code or name instead.' };
  const quantity = readNumber(form.quantity);
  if (quantity === null || quantity <= 0 || quantity > MAX_QUANTITY) return { ok: false, problem: 'Enter a quantity above 0 (up to 3 decimals).' };
  const typedRate = str(form.rate);
  let rate: number | null = null;
  if (typedRate) {
    rate = readNumber(typedRate, 2);
    if (rate === null || rate <= 0 || rate > MAX_RATE) return { ok: false, problem: 'Enter the rate as a number above 0, or leave it empty for the usual price.' };
  }
  return { ok: true, value: { action: next, item: { productId: term ? '' : productId, term, quantity, rate } } };
}

/** ₹ with Indian digit grouping and no needless decimals. */
export function inr(amount: number): string {
  return `₹${amount.toLocaleString('en-IN', { minimumFractionDigits: 0, maximumFractionDigits: 2 })}`;
}

const lineText = (line: FlowLine, index: number) => `${index + 1}. ${line.label} · ${line.quantity} ${line.uom} × ${inr(line.rate)} = ${inr(Math.round(line.quantity * line.rate * 100) / 100)}`;

/** What the items screen shows above the fields: the lines so far (the latest ones when there are many) and how many. */
export function itemsSummary(lines: FlowLine[], note?: string): string {
  const head = note ? `${note}\n\n` : '';
  if (lines.length === 0) return `${head}No items yet.`;
  const shown = lines.slice(-SHOWN_LINES);
  const before = lines.length - shown.length;
  const rows = shown.map((line, i) => lineText(line, before + i));
  return `${head}On the order (${lines.length} item${lines.length === 1 ? '' : 's'}):\n${before > 0 ? `… ${before} earlier\n` : ''}${rows.join('\n')}`;
}

/** The review screen: who, where, when, every line, and the server's totals. */
export function reviewText(args: { order: FlowOrder; supplierName: string; warehouseName: string; lines: FlowLine[]; pricesIncludeTax: boolean }): string {
  const { order, lines } = args;
  const totals = poOrderTotals(lines, args.pricesIncludeTax);
  const shown = lines.slice(-SHOWN_LINES);
  const before = lines.length - shown.length;
  const head = [`Supplier: ${args.supplierName}`, `Warehouse: ${args.warehouseName}`, `PO date: ${order.poDate}`, `Payment terms: ${order.paymentTerms}`, ...(order.remarks ? [`Remarks: ${order.remarks}`] : [])].join('\n');
  const rows = `${before > 0 ? `… ${before} earlier lines\n` : ''}${shown.map((line, i) => lineText(line, before + i)).join('\n')}`;
  const sums = [`Subtotal (excl. GST): ${inr(totals.subtotal)}`, `GST: ${inr(totals.taxTotal)}`, `Total: ${inr(totals.grandTotal)}`].join('\n');
  return `${head}\n\n${rows}\n\n${sums}`;
}

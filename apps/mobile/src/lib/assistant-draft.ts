/**
 * What a draft card shows and allows: which way Approve is pressed, whether a stopped list can be carried on, and
 * what "Done" opens. The server decides everything that matters (totals, permissions, when "Confirm it's you" is
 * needed); these only choose words and routes. No React Native imports: tested in assistant-draft.test.ts.
 */
import { savedRoute } from '@/lib/save-once';

/** The record a finished draft made or changed, as the server names it. */
export type TaskRecord = { kind: string; id: string | null; number: string | null; nextStep: string | null };

export type ConfirmKind = 'fingerprint' | 'hold' | 'tap';

/** Drafts that move stock, or promise it, or write to a customer, as soon as they are approved: Approve is pressed for a second. */
const HOLD_TYPES = new Set([
  'sales.confirm_so',
  'purchase.post_gr',
  'inventory.post_stock_transfer',
  'inventory.create_goods_issue',
  'reading.goods_issue',
  'reading.gi_return',
  'collections.payment_request',
]);

export function confirmKind(draft: { type: string; stepUp?: boolean }): ConfirmKind {
  if (draft.stepUp) return 'fingerprint';
  return HOLD_TYPES.has(draft.type) ? 'hold' : 'tap';
}

/** A list that stopped part way can be carried on. A payment is never repeated: it is asked for again. */
export function canRetry(draft: { type: string; status: string; list?: unknown; outcomeUnknown?: boolean }): boolean {
  return draft.status === 'FAILED' && draft.list !== undefined && !draft.outcomeUnknown && !draft.type.startsWith('payments.');
}

const DRAFT_NAMES: Record<string, string> = {
  'purchase.create_po': 'Purchase order',
  'purchase.confirm_po': 'Confirm a purchase order',
  'purchase.create_gr': 'Goods receipt',
  'purchase.receive_po': 'Goods receipt',
  'purchase.post_gr': 'Add received goods to stock',
  'sales.create_so': 'Sales order',
  'sales.confirm_so': 'Confirm a sales order',
  'sales.create_invoice': 'Invoice',
  'inventory.create_stock_transfer': 'Stock transfer',
  'inventory.post_stock_transfer': 'Post a stock transfer',
  'inventory.write_off': 'Write-off',
  'inventory.create_goods_issue': 'Goods issue',
  'catalog.create_product': 'New product',
  'catalog.update_product': 'Product change',
  'catalog.remove_product': 'Remove a product',
  'partner.create_supplier': 'New supplier',
  'partner.update_supplier': 'Supplier change',
  'partner.create_customer': 'New customer',
  'partner.update_customer': 'Customer change',
  'payments.record_customer_payment': 'Payment received',
  'payments.record_supplier_payment': 'Supplier payment',
  'collections.payment_request': 'Ask for payment',
  'data_import.confirm': 'File import',
  'reading.po': 'Purchase order',
  'reading.gr': 'Goods receipt',
  'reading.add_products': 'New products',
  'reading.so': 'Sales order',
  'reading.quotation': 'Quotation',
  'reading.stocktake': 'Stock count',
  'reading.opening_stock': 'Opening stock',
  'reading.price_change': 'Price change',
  'reading.customer_return': 'Customer return',
  'reading.delivery_note': 'Delivery note',
  'reading.supplier_return': 'Supplier return',
  'reading.supplier_bill': 'Supplier bill',
  'reading.goods_issue': 'Goods issue',
  'reading.gi_return': 'Unused stock return',
};

const named = (table: Record<string, string>, key: string): string | undefined =>
  Object.prototype.hasOwnProperty.call(table, key) ? table[key] : undefined;

export const draftName = (type: string): string => named(DRAFT_NAMES, type) ?? 'Draft';

const RECORD_NAMES: Record<string, string> = {
  'purchase-order': 'Purchase order',
  'goods-receipt': 'Goods receipt',
  'sales-order': 'Sales order',
  'sales-quotation': 'Quotation',
  invoice: 'Invoice',
  'supplier-bill': 'Supplier bill',
  'stock-transfer': 'Stock transfer',
  'stock-count': 'Stock count',
  'damaged-stock': 'Write-off',
  'goods-issue': 'Goods issue',
  product: 'Product',
  'product-list': 'Products',
  supplier: 'Supplier',
  customer: 'Customer',
  'customer-return': 'Customer return',
  'delivery-note': 'Delivery note',
  'supplier-return': 'Supplier return',
};

/** "Purchase order PO-0012", or just the kind when there is no number. */
export function recordTitle(record: Pick<TaskRecord, 'kind' | 'number'>): string {
  return [named(RECORD_NAMES, record.kind) ?? 'Record', record.number].filter(Boolean).join(' ');
}

/** What opens when there is no one record: the list it is in. */
const LISTS: Record<string, string> = { 'product-list': '/products', 'goods-issue': '/goods-issues' };

/** The phone's page for a record, or null when the phone has none. */
export function recordRoute(record: Pick<TaskRecord, 'kind' | 'id'>): string | null {
  if (!record.id) return named(LISTS, record.kind) ?? null;
  // The server calls a write-off by its stock name.
  return savedRoute(record.kind === 'damaged-stock' ? 'damage-report' : record.kind, record.id);
}

/** Records the server makes a PDF of. */
const PDF_KINDS = new Set(['purchase-order', 'goods-receipt', 'sales-order', 'sales-quotation', 'supplier-bill', 'goods-issue', 'invoice']);

export function recordPdf(record: TaskRecord): { url: string; filename: string } | null {
  if (!record.id || !PDF_KINDS.has(record.kind) || !/^[A-Za-z0-9-]{1,64}$/.test(record.id)) return null;
  const name = (record.number ?? record.kind).replace(/[^A-Za-z0-9_-]+/g, '-');
  return { url: `/documents/${record.kind}/${record.id}/pdf`, filename: `${name}.pdf` };
}

const NEXT_STEPS: Record<string, string> = {
  CONFIRM_ORDER: 'Open to confirm it',
  INVOICE_ORDER: 'Open to invoice it',
  POST_TO_STOCK: 'Open to add to stock',
  POST_TRANSFER: 'Open to post it',
};

/** The label of the button that opens a record: it says the next step when the server names one. */
export function openLabel(record: TaskRecord): string {
  return (record.nextStep ? named(NEXT_STEPS, record.nextStep) : undefined) ?? 'Open';
}

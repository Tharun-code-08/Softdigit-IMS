/**
 * The record a finished draft made or changed, in one shape for every kind of draft, so the app can open it without
 * knowing what each step returns. Beside `task-documents.ts`, which picks the PDF to send on WhatsApp.
 */
export type TaskRecordKind =
  | 'purchase-order'
  | 'goods-receipt'
  | 'sales-order'
  | 'sales-quotation'
  | 'invoice'
  | 'supplier-bill'
  | 'stock-transfer'
  | 'stock-count'
  | 'damaged-stock'
  | 'goods-issue'
  | 'product'
  | 'product-list'
  | 'supplier'
  | 'customer'
  | 'customer-return'
  | 'delivery-note'
  | 'supplier-return';

export type TaskNextStep = 'CONFIRM_ORDER' | 'INVOICE_ORDER' | 'POST_TO_STOCK' | 'POST_TRANSFER' | 'SHARE_PDF';

/** `id` is null when there is a list to open, not one record. */
export type TaskRecord = { kind: TaskRecordKind; id: string | null; number: string | null; nextStep: TaskNextStep | null };

/** The goods issues an unused stock return brought stock back from. */
export type ReturnedIssue = { id: string; giNumber: string | null };

/** A next step, offered only while the record is in the status that step needs (no statuses: always). */
type Next = { step: TaskNextStep; whenStatus?: readonly string[]; /** A result with no status says nothing against it. */ unsetOk?: boolean };

const CONFIRM: Next = { step: 'CONFIRM_ORDER', whenStatus: ['DRAFT'], unsetOk: true };
const INVOICE: Next = { step: 'INVOICE_ORDER', whenStatus: ['CONFIRMED'] };
const POST: Next = { step: 'POST_TO_STOCK', whenStatus: ['DRAFT'], unsetOk: true };
const POST_TRANSFER: Next = { step: 'POST_TRANSFER', whenStatus: ['DRAFT'], unsetOk: true };
const SHARE: Next = { step: 'SHARE_PDF' };

type Rule = {
  kind: TaskRecordKind;
  /** The step whose result names the record; a one-step draft's step is its own type. */
  step?: string;
  /** Where the number is in that result ("invoice.invoiceNumber": a record the result only points at). */
  number?: string;
  /** The id is in the approved draft, not in the result: a payment opens what was paid, and a request for one the invoice. */
  idFromPayload?: string;
  next?: Next;
};

/** A draft whose record is a list (`id` null), or the goods issue a return came back from. */
type Special = { list: TaskRecordKind } | { returned: TaskRecordKind };

const RULES: Record<string, Rule | Special> = {
  'purchase.create_po': { kind: 'purchase-order', number: 'poNumber', next: CONFIRM },
  'purchase.confirm_po': { kind: 'purchase-order', number: 'poNumber' },
  'sales.create_so': { kind: 'sales-order', number: 'soNumber', next: CONFIRM },
  'sales.confirm_so': { kind: 'sales-order', number: 'soNumber', next: INVOICE },
  'purchase.create_gr': { kind: 'goods-receipt', number: 'grNumber', next: POST },
  'purchase.receive_po': { kind: 'goods-receipt', step: 'purchase.create_gr', number: 'grNumber', next: POST },
  'purchase.post_gr': { kind: 'goods-receipt', number: 'grNumber' },
  'sales.create_invoice': { kind: 'invoice', number: 'invoiceNumber', next: SHARE },
  'inventory.create_stock_transfer': { kind: 'stock-transfer', number: 'transferNumber', next: POST_TRANSFER },
  'inventory.post_stock_transfer': { kind: 'stock-transfer', number: 'transferNumber' },
  'inventory.write_off': { kind: 'damaged-stock', number: 'damageNumber' },
  'inventory.create_goods_issue': { kind: 'goods-issue', number: 'giNumber' },
  'catalog.create_product': { kind: 'product', number: 'productCode' },
  'catalog.update_product': { kind: 'product', number: 'productCode' },
  'catalog.remove_product': { list: 'product-list' },
  'partner.create_supplier': { kind: 'supplier', number: 'supplierCode' },
  'partner.update_supplier': { kind: 'supplier', number: 'supplierCode' },
  'partner.create_customer': { kind: 'customer', number: 'customerCode' },
  'partner.update_customer': { kind: 'customer', number: 'customerCode' },
  'payments.record_customer_payment': { kind: 'invoice', idFromPayload: 'invoiceId', number: 'invoice.invoiceNumber' },
  'payments.record_supplier_payment': { kind: 'supplier-bill', idFromPayload: 'supplierBillId', number: 'supplierBill.billNumber' },
  'collections.payment_request': { kind: 'invoice', idFromPayload: 'invoiceId', number: 'invoiceNumber' },
  // Lists read from a photo, a file or words.
  'reading.po': { kind: 'purchase-order', step: 'reading.create_po', number: 'poNumber', next: CONFIRM },
  'reading.gr': { kind: 'goods-receipt', step: 'reading.create_gr', number: 'grNumber', next: POST },
  'reading.add_products': { list: 'product-list' },
  'reading.so': { kind: 'sales-order', step: 'reading.create_so', number: 'soNumber', next: CONFIRM },
  'reading.quotation': { kind: 'sales-quotation', step: 'reading.create_quotation', number: 'quoteNumber' },
  // The count is made by the first step; the second only sends it for approval.
  'reading.stocktake': { kind: 'stock-count', step: 'reading.create_stocktake', number: 'sessionNumber' },
  'reading.opening_stock': { list: 'product-list' },
  'reading.price_change': { list: 'product-list' },
  'reading.customer_return': { kind: 'customer-return', step: 'reading.create_customer_return', number: 'returnNumber' },
  'reading.delivery_note': { kind: 'delivery-note', step: 'reading.create_delivery_note', number: 'dnNumber' },
  'reading.supplier_return': { kind: 'supplier-return', step: 'reading.create_supplier_return', number: 'returnNumber' },
  'reading.supplier_bill': { kind: 'supplier-bill', step: 'reading.create_supplier_bill', number: 'billNumber' },
  'reading.goods_issue': { kind: 'goods-issue', step: 'reading.create_goods_issue', number: 'giNumber' },
  'reading.gi_return': { returned: 'goods-issue' },
};

const objectOf = (value: unknown): Record<string, unknown> | null =>
  value && typeof value === 'object' && !Array.isArray(value) ? (value as Record<string, unknown>) : null;

const textOf = (value: unknown): string | null => (typeof value === 'string' && value ? value : null);

const at = (source: Record<string, unknown> | null, path: string): string | null =>
  textOf(path.split('.').reduce<unknown>((node, key) => objectOf(node)?.[key], source));

function nextStepFor(next: Next | undefined, status: unknown): TaskNextStep | null {
  if (!next) return null;
  if (!next.whenStatus) return next.step;
  if (status === undefined) return next.unsetOk ? next.step : null;
  return typeof status === 'string' && next.whenStatus.includes(status) ? next.step : null;
}

/** What kind of record a draft is for, known before it is approved; null for a type with none, or with more than one. */
export function recordKindOf(taskType: string): TaskRecordKind | null {
  const rule = Object.hasOwn(RULES, taskType) ? RULES[taskType] : undefined;
  if (!rule || 'returned' in rule) return null;
  return 'list' in rule ? rule.list : rule.kind;
}

/**
 * The record of a completed task: `results` are its steps' results by step name. Null for a type with none (an import)
 * and when the result does not name the record.
 */
export function recordOfTask(taskType: string, payload: unknown, results: Readonly<Record<string, unknown>>, returned: readonly ReturnedIssue[] = []): TaskRecord | null {
  // Only the types listed here: a name like "constructor" must not find something on Object.prototype.
  const rule = Object.hasOwn(RULES, taskType) ? RULES[taskType] : undefined;
  if (!rule) return null;
  if ('list' in rule) return { kind: rule.list, id: null, number: null, nextStep: null };
  if ('returned' in rule) {
    // A return spread over several issues has no one record to open.
    const only = returned.length === 1 ? returned[0] : undefined;
    return { kind: rule.returned, id: only?.id ?? null, number: only?.giNumber ?? null, nextStep: null };
  }
  const result = objectOf(results[rule.step ?? taskType]);
  const id = textOf(rule.idFromPayload ? objectOf(payload)?.[rule.idFromPayload] : result?.id);
  if (!id) return null;
  return { kind: rule.kind, id, number: rule.number ? at(result, rule.number) : null, nextStep: nextStepFor(rule.next, result?.status) };
}

/** A record read back from a saved message, or null when what is there is not one. */
export function savedRecord(value: unknown): TaskRecord | null {
  const record = objectOf(value);
  const kind = textOf(record?.kind);
  if (!record || !kind) return null;
  return {
    kind: kind as TaskRecordKind,
    id: textOf(record.id),
    number: textOf(record.number),
    nextStep: textOf(record.nextStep) as TaskNextStep | null,
  };
}

/**
 * The goods receipt form's rules: what a line is, what a scan adds, what must be fixed before saving,
 * and the request the server takes (POST /goods-receipts). The server checks it all again. Pure,
 * tested in receipt-form.test.ts.
 */
import type { FieldErrors } from '@/lib/errors';
import { isValidDateString } from '@/lib/local-date';
import { parseQuantity } from '@/lib/quantity';
import { addQuantity } from '@/lib/scan-add';
import { serialProblem } from '@/lib/serials';

export type ExpiryRule = 'NONE' | 'OPTIONAL' | 'MANDATORY';

export type ReceiptLine = {
  /** This line on the form: one product can have two (two batches). */
  lineId: string;
  productId: string;
  label: string;
  quantity: string;
  uom: string;
  purchaseRate: string;
  storageLocationId: string;
  /** YYYY-MM-DD, or empty. */
  expiryDate: string;
  batchNumber: string;
  /** Against an order: what of the product is still to come. */
  remainingQty?: number;
  serialised?: boolean;
  serials?: string[];
  /** Whether the product's expiry dates are required; unknown until the product is read. */
  expiry?: ExpiryRule;
};

export type ReceiptForm = {
  shopId: string;
  grDate: string;
  receiptType: 'FULL' | 'PARTIAL' | null;
  inwardShift: 'DAY_SHIFT' | 'NIGHT_SHIFT' | '';
  supplierName: string;
  supplierRef: string;
  remarks: string;
  lines: ReceiptLine[];
  /** The order the lines are for: '' once an order is left. Unset where none was ever laid over the form. */
  orderId?: string;
};

let made = 0;
export const newLineId = (): string => `l${Date.now().toString(36)}-${(made += 1)}`;

/** Lines kept by an earlier build have no id of their own. */
export function withLineIds(lines: ReadonlyArray<Omit<ReceiptLine, 'lineId'> & { lineId?: string }>): ReceiptLine[] {
  return lines.map((line) => ({ ...line, lineId: line.lineId || newLineId() }));
}

/** All of one product on the form, across its lines. */
export function enteredOf(lines: ReadonlyArray<Pick<ReceiptLine, 'productId' | 'quantity'>>, productId: string): number {
  return lines.filter((l) => l.productId === productId).reduce((sum, l) => addQuantity(sum, parseQuantity(l.quantity) || 0), 0);
}

/** The first line of a product that brings in more than its order still waits for. */
export function overReceived(lines: readonly ReceiptLine[]): { line: ReceiptLine; entered: number; remaining: number } | null {
  for (const line of lines) {
    if (line.remainingQty == null) continue;
    const entered = enteredOf(lines, line.productId);
    if (entered > line.remainingQty) return { line, entered, remaining: line.remainingQty };
  }
  return null;
}

/** "Full" only when every product the order still waits for is brought in, all of it. */
export function typeFromLines(lines: readonly ReceiptLine[], stillOpen: ReadonlyMap<string, number> | null): 'FULL' | 'PARTIAL' {
  if (!stillOpen) return 'FULL';
  return [...stillOpen].every(([productId, remaining]) => enteredOf(lines, productId) === remaining) ? 'FULL' : 'PARTIAL';
}

export type NewReceiptLine = Pick<ReceiptLine, 'productId' | 'label' | 'uom' | 'purchaseRate' | 'serialised' | 'expiry'>;

export type ScanOutcome =
  | { kind: 'added' | 'incremented'; lines: ReceiptLine[] }
  /** Nothing was added: all of it is entered, the pack holds more than is left, or the order has none. */
  | { kind: 'full' | 'too-many' | 'not-on-order'; lines: ReceiptLine[]; left: number };

/** A scan or a pick: adds to the product's last line, or starts one. Against an order nothing goes past what is left. */
export function addToReceipt(
  lines: ReceiptLine[],
  product: NewReceiptLine,
  quantity: number,
  options: { order: boolean; storageLocationId: string },
): ScanOutcome {
  const own = lines.filter((l) => l.productId === product.productId);
  const last = own[own.length - 1];
  if (options.order && !last) return { kind: 'not-on-order', lines, left: 0 };
  if (last?.remainingQty != null) {
    const left = Math.max(0, addQuantity(last.remainingQty, -enteredOf(lines, product.productId)));
    if (left <= 0) return { kind: 'full', lines, left };
    if (quantity > left) return { kind: 'too-many', lines, left };
  }
  if (last) {
    return { kind: 'incremented', lines: lines.map((l) => (l.lineId === last.lineId ? { ...l, quantity: String(addQuantity(parseQuantity(l.quantity) || 0, quantity)) } : l)) };
  }
  return {
    kind: 'added',
    lines: [...lines, { ...product, lineId: newLineId(), quantity: String(quantity), storageLocationId: options.storageLocationId, expiryDate: '', batchNumber: '', serials: [] }],
  };
}

/** A second line of the same product, for another batch, right under the first. */
export function splitLine(lines: ReceiptLine[], lineId: string): ReceiptLine[] {
  const at = lines.findIndex((l) => l.lineId === lineId);
  if (at < 0) return lines;
  const copy: ReceiptLine = { ...lines[at]!, lineId: newLineId(), quantity: '', batchNumber: '', expiryDate: '', serials: [] };
  return [...lines.slice(0, at + 1), copy, ...lines.slice(at + 1)];
}

/**
 * When an order is laid over the form, the lines on it stay only if there are some: a restored entry, or a correction
 * whose lines are not for another order. Lines typed since an order was left are for none, so they stay too. Otherwise
 * the order's open lines are filled in.
 */
export function keepsEnteredLines(count: number, restored: boolean, correcting: { linesOrderId: string | undefined; orderId: string } | null): boolean {
  if (count === 0) return false;
  if (!correcting) return restored;
  return !correcting.linesOrderId || correcting.linesOrderId === correcting.orderId;
}

export type ReceiptProblem = { message: string; lineId?: string; field?: 'quantity' | 'purchaseRate' | 'expiryDate' | 'serials' };

/** The first thing to fix, or null. An expiry date is asked only where it is required, and only to post. */
export function receiptProblem(form: ReceiptForm, today: string, options: { post: boolean }): ReceiptProblem | null {
  if (!form.shopId) return { message: 'Select a shop.' };
  if (!form.grDate) return { message: 'Date is required' };
  if (form.grDate > today) return { message: 'The receipt date cannot be in the future.' };
  if (!form.supplierName.trim()) return { message: 'Supplier name is required' };
  if (form.lines.length === 0) return { message: 'Add at least one product line.' };
  for (const line of form.lines) {
    if (!(parseQuantity(line.quantity) > 0)) return { message: `${line.label}: enter a quantity greater than 0.`, lineId: line.lineId, field: 'quantity' };
    const rate = Number(line.purchaseRate);
    if (!Number.isFinite(rate) || rate < 0) return { message: `${line.label}: the purchase rate is 0 or more.`, lineId: line.lineId, field: 'purchaseRate' };
    const expiry = line.expiry === 'NONE' ? '' : line.expiryDate.trim();
    if (expiry && !isValidDateString(expiry)) return { message: `${line.label}: choose the expiry date again.`, lineId: line.lineId, field: 'expiryDate' };
    if (!expiry && options.post && line.expiry === 'MANDATORY') return { message: `${line.label}: choose the expiry date before posting.`, lineId: line.lineId, field: 'expiryDate' };
    const serial = line.serialised ? serialProblem(line.label, line.quantity, line.serials ?? []) : null;
    if (serial) return { message: serial, lineId: line.lineId, field: 'serials' };
  }
  const over = overReceived(form.lines);
  if (over) return { message: `${over.line.label}: only ${over.remaining} still to come on this order.`, lineId: over.line.lineId, field: 'quantity' };
  return null;
}

export type ReceiptBody = {
  grDate: string;
  shopId: string;
  receiptType: 'FULL' | 'PARTIAL';
  receiptSource: 'PURCHASE_ORDER' | 'OUTSIDE';
  purchaseOrderId?: string;
  inwardShift?: 'DAY_SHIFT' | 'NIGHT_SHIFT';
  supplierName: string;
  supplierRef?: string;
  remarks?: string;
  items: Array<{
    productId: string;
    quantity: number;
    uom: string;
    purchaseRate: number;
    storageLocationId: string;
    expiryDate?: string;
    batchNumber?: string;
    serialNumbers?: string[];
  }>;
};

export function receiptBody(form: ReceiptForm, options: { purchaseOrderId?: string; receiptType: 'FULL' | 'PARTIAL'; defaultLocationId: string }): ReceiptBody {
  const order = options.purchaseOrderId;
  return {
    grDate: form.grDate,
    shopId: form.shopId,
    receiptType: options.receiptType,
    receiptSource: order ? 'PURCHASE_ORDER' : 'OUTSIDE',
    ...(order ? { purchaseOrderId: order } : {}),
    ...(!order && form.inwardShift ? { inwardShift: form.inwardShift } : {}),
    supplierName: form.supplierName.trim(),
    ...(form.supplierRef.trim() ? { supplierRef: form.supplierRef.trim() } : {}),
    ...(form.remarks.trim() ? { remarks: form.remarks.trim() } : {}),
    items: form.lines.map((line) => {
      const expiry = line.expiry === 'NONE' ? '' : line.expiryDate.trim();
      const batch = line.batchNumber.trim();
      return {
        productId: line.productId,
        quantity: parseQuantity(line.quantity),
        uom: line.uom,
        purchaseRate: Number(line.purchaseRate),
        storageLocationId: line.storageLocationId || options.defaultLocationId,
        ...(expiry ? { expiryDate: expiry } : {}),
        ...(batch ? { batchNumber: batch } : {}),
        ...(line.serialised ? { serialNumbers: line.serials ?? [] } : {}),
      };
    }),
  };
}

/** The server's "items.0.quantity" as the fields of this form's first line. */
export function lineErrors(fields: FieldErrors, lines: ReadonlyArray<{ lineId: string }>): Record<string, Record<string, string>> {
  const out: Record<string, Record<string, string>> = {};
  for (const [path, message] of Object.entries(fields)) {
    const match = /^items\.(\d+)\.(.+)$/.exec(path);
    const line = match ? lines[Number(match[1])] : undefined;
    if (line && match) (out[line.lineId] ??= {})[match[2]!] = message;
  }
  return out;
}

const text = (value: unknown): string => (typeof value === 'string' ? value : typeof value === 'number' ? String(value) : '');

/** A queued document without its form (kept by an earlier build): the form filled from what was to be sent. */
export function receiptFormFromPayload(payload: Record<string, unknown>): ReceiptForm {
  const items = Array.isArray(payload.items) ? (payload.items as Record<string, unknown>[]) : [];
  return {
    shopId: text(payload.shopId),
    grDate: text(payload.grDate),
    receiptType: payload.receiptType === 'PARTIAL' ? 'PARTIAL' : payload.receiptType === 'FULL' ? 'FULL' : null,
    inwardShift: payload.inwardShift === 'DAY_SHIFT' || payload.inwardShift === 'NIGHT_SHIFT' ? payload.inwardShift : '',
    supplierName: text(payload.supplierName),
    supplierRef: text(payload.supplierRef),
    remarks: text(payload.remarks),
    lines: items.map((item) => ({
      lineId: newLineId(),
      productId: text(item.productId),
      label: 'Product',
      quantity: text(item.quantity),
      uom: text(item.uom),
      purchaseRate: text(item.purchaseRate),
      storageLocationId: text(item.storageLocationId),
      expiryDate: text(item.expiryDate).slice(0, 10),
      batchNumber: text(item.batchNumber),
      serialised: Array.isArray(item.serialNumbers),
      serials: Array.isArray(item.serialNumbers) ? (item.serialNumbers as string[]) : [],
    })),
  };
}

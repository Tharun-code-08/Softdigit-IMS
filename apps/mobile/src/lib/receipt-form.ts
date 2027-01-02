/**
 * The goods receipt form's rules: what a line is, what a scan adds, what must be fixed before saving,
 * and the request the server takes (POST /goods-receipts). The server checks it all again. Pure,
 * tested in receipt-form.test.ts.
 */
import { ownBody, type CompanyField, type OwnAnswers } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';
import { isValidDateString } from '@/lib/local-date';
import { receiptRate } from '@/lib/po-form';
import { parseQuantity } from '@/lib/quantity';
import { answersSent, keptAnswers, lineName, UNNAMED, type Facts } from '@/lib/queued-form';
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
  /** The answers to the company's own fields. */
  own: OwnAnswers;
};

/** What can be marked in a line, in the server's words (`lines` of the form). */
export const RECEIPT_LINE_MARKS = ['quantity', 'purchaseRate', 'expiryDate', 'batchNumber', 'storageLocationId', 'serialNumbers'] as const;

export const emptyReceipt = (shopId: string, today: string): ReceiptForm => ({
  shopId, grDate: today, receiptType: null, inwardShift: '', supplierName: '', supplierRef: '', remarks: '', lines: [], own: {},
});

let made = 0;
export const newLineId = (): string => `l${Date.now().toString(36)}-${(made += 1)}`;

/** Lines kept by an earlier build have no id of their own. */
export function withLineIds(lines: ReadonlyArray<Omit<ReceiptLine, 'lineId'> & { lineId?: string }>): ReceiptLine[] {
  return lines.map((line) => ({ ...line, lineId: line.lineId || newLineId() }));
}

const NOTHING_TYPED = { quantity: '', uom: '', purchaseRate: '', storageLocationId: '', expiryDate: '', batchNumber: '' };
/** What a kept or queued entry holds, made whole: earlier builds left some of it out. */
export function restoredReceipt(kept: unknown, start: ReceiptForm): ReceiptForm {
  const was = (typeof kept === 'object' && kept !== null ? kept : {}) as Partial<ReceiptForm>;
  return {
    shopId: was.shopId || start.shopId,
    grDate: was.grDate || start.grDate,
    receiptType: was.receiptType ?? null,
    inwardShift: was.inwardShift ?? '',
    supplierName: was.supplierName ?? '',
    supplierRef: was.supplierRef ?? '',
    remarks: was.remarks ?? '',
    lines: Array.isArray(was.lines) ? withLineIds(was.lines.map((line) => ({ ...NOTHING_TYPED, ...line }))) : [],
    orderId: was.orderId,
    own: keptAnswers(was.own),
  };
}

/** Nothing is worth keeping yet. Against an order and in a correction only the lines count: the rest is filled in by itself. */
export const isEmptyReceipt = ({ lines, supplierName, remarks, supplierRef, own, orderId }: ReceiptForm, { isCorrection = false } = {}): boolean =>
  lines.length === 0 && (isCorrection || Boolean(orderId) || (!supplierName.trim() && !remarks.trim() && !supplierRef.trim() && Object.keys(own).length === 0));

const typedIn = ({ productId, quantity, purchaseRate, storageLocationId, expiryDate, batchNumber, serials = [] }: ReceiptLine) => [productId, quantity, purchaseRate, storageLocationId, expiryDate, batchNumber, serials];
/** Whether two lists of lines say the same of what a person types. What is read about a product or an order is none of that. */
export const sameReceiptLines = (one: readonly ReceiptLine[], other: readonly ReceiptLine[]): boolean => JSON.stringify(one.map(typedIn)) === JSON.stringify(other.map(typedIn));

/** Another shop has storage places of its own. */
export const withReceivingShop = ({ lines }: ReceiptForm, shopId: string): Partial<ReceiptForm> => ({ shopId, lines: lines.map((line) => ({ ...line, storageLocationId: '' })) });

/** A product without a purchase price leaves the rate empty, so that it is asked for: with 0 the stock would stand in the books at no value. */
export function rateOf(price: unknown): string {
  const rate = Number(price);
  return Number.isFinite(rate) && rate > 0 ? String(rate) : '';
}

/** What a receipt reads of the order it is against. */
export type OrderToReceive = {
  id: string;
  shopId: string;
  supplier: string;
  remarks: string | null;
  items: readonly { productId: string; orderQty: number; rate: number; lineDescription: string | null; product?: { productCode: string; description: string; uom?: string } }[];
  /** A row for each line. `receivedQty` is what came of the product on all its lines, and not on this one alone. */
  receiptProgress?: readonly { productId: string; receivedQty: number }[];
};

/** What the order still waits for, by product: all of it that was ordered, on however many lines, less what has come. */
export function leftOnOrder({ items, receiptProgress = [] }: OrderToReceive): Map<string, number> {
  const ordered = new Map<string, number>();
  for (const { productId, orderQty } of items) ordered.set(productId, addQuantity(ordered.get(productId) ?? 0, Number(orderQty)));
  const came = new Map(receiptProgress.map(({ productId, receivedQty }) => [productId, Number(receivedQty)]));
  return new Map([...ordered].map(([productId, quantity]) => [productId, Math.max(0, addQuantity(quantity, -(came.get(productId) ?? 0)))]));
}

type QueuedDocument = { id: string; path: string; state: string; payload: Record<string, unknown> };
/** What a document in the queue of the phone brings of an order, or null when it is no receipt against one. A finished row does not say it any more. */
export function receivedIn({ path, payload }: Pick<QueuedDocument, 'path' | 'payload'>): { orderId: string; items: { productId: string; quantity: number }[] } | null {
  const { purchaseOrderId, items } = payload as { purchaseOrderId?: unknown; items?: unknown };
  if (path !== '/goods-receipts' || typeof purchaseOrderId !== 'string' || !purchaseOrderId || !Array.isArray(items)) return null;
  return { orderId: purchaseOrderId, items: (items as { productId: string; quantity: unknown }[]).map(({ productId, quantity }) => ({ productId, quantity: Number(quantity) || 0 })) };
}

/**
 * What other receipts for this order hold that are still on the phone, by product: the server does not know of it yet. `self`: the rows that are the document on
 * the form itself, such as the refused one that is corrected. Counted too, they would take away their own goods.
 */
export function waitingOnPhone(rows: readonly QueuedDocument[], orderId: string, self: readonly string[]): Map<string, number> {
  const waiting = new Map<string, number>();
  for (const row of rows) {
    const received = row.state === 'done' || self.includes(row.id) ? null : receivedIn(row);
    if (received?.orderId !== orderId) continue;
    for (const { productId, quantity } of received.items) waiting.set(productId, addQuantity(waiting.get(productId) ?? 0, quantity));
  }
  return waiting;
}
/** What is still to come beside what waits on the phone, or a second receipt would offer the same goods again. */
export const minusWaiting = (left: ReadonlyMap<string, number>, waiting: ReadonlyMap<string, number>): Map<string, number> =>
  new Map([...left].map(([productId, quantity]) => [productId, Math.max(0, addQuantity(quantity, -(waiting.get(productId) ?? 0)))]));

/** The order laid over the form: its shop, its supplier, and a line for each product that is still to come. `left`: less what waits on the phone. */
export function orderLaidOver(order: OrderToReceive, left: ReadonlyMap<string, number> = leftOnOrder(order)): Pick<ReceiptForm, 'shopId' | 'supplierName' | 'orderId' | 'lines'> {
  const lines: ReceiptLine[] = [];
  for (const { productId, rate, lineDescription, product } of order.items) {
    const stillToCome = left.get(productId) ?? 0;
    if (stillToCome <= 0 || lines.some((line) => line.productId === productId)) continue;
    lines.push({
      lineId: `po-${productId}`,
      productId,
      label: lineName({ productCode: product?.productCode ?? '', description: product?.description ?? lineDescription ?? '' }),
      quantity: String(stillToCome),
      // The product's own unit. 'UNIT' only where an answer has none: it is then read from the product.
      uom: product?.uom || 'UNIT',
      // MRP pricing: the order's rate includes GST, which is not part of stock value, so the receipt starts without it (as on the web).
      purchaseRate: String(receiptRate(order.remarks, productId, Number(rate ?? 0))),
      storageLocationId: '',
      expiryDate: '',
      batchNumber: '',
      remainingQty: stillToCome,
      serials: [],
    });
  }
  return { shopId: order.shopId, supplierName: order.supplier, orderId: order.id, lines };
}

/** The products whose unit, serial numbers and expiry rule are still to be read. */
export const unknownProducts = (lines: readonly ReceiptLine[]): string[] => lines.filter(({ expiry }) => expiry === undefined).map(({ productId }) => productId);

/**
 * The lines with what was read about them since: of the product where a line came without it, and of the order, `left`, what it
 * still waits for now. Nobody has typed this, so it is never taken for typed.
 */
export function linesAsKnown(lines: readonly ReceiptLine[], { facts, hasSerials, left }: { facts: Facts; hasSerials: boolean; left: ReadonlyMap<string, number> | null }): ReceiptLine[] {
  return lines.map((line) => {
    const product = line.expiry === undefined ? facts.get(line.productId) : undefined;
    return {
      ...line,
      ...(product
        ? {
            expiry: product.expiryTracking ?? 'OPTIONAL',
            uom: (!line.uom || line.uom === 'UNIT') && product.uom ? product.uom : line.uom,
            serialised: hasSerials && Boolean(product.isSerialised),
            label: line.label === UNNAMED ? lineName(product) : line.label,
          }
        : {}),
      ...(left ? { remainingQty: left.get(line.productId) ?? 0 } : {}),
    };
  });
}

/** All of one product on the form, across its lines. */
export function enteredOf(lines: ReadonlyArray<Pick<ReceiptLine, 'productId' | 'quantity'>>, productId: string): number {
  return lines.filter((l) => l.productId === productId).reduce((sum, l) => addQuantity(sum, parseQuantity(l.quantity) || 0), 0);
}

/** "Full" only when every product the order still waits for is brought in, all of it. `left`: `leftOnOrder`, or null without an order. */
export function typeFromLines(lines: readonly ReceiptLine[], left: ReadonlyMap<string, number> | null): 'FULL' | 'PARTIAL' {
  if (!left) return 'FULL';
  return [...left].every(([productId, remaining]) => remaining <= 0 || enteredOf(lines, productId) === remaining) ? 'FULL' : 'PARTIAL';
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

function lineProblems(line: ReceiptLine, lines: readonly ReceiptLine[], { isPost, hasPlace }: { isPost: boolean; hasPlace: boolean }): FieldErrors {
  const wrong: FieldErrors = {};
  const { quantity, purchaseRate, remainingQty, serialised, serials = [], label, storageLocationId } = line;
  if (!(parseQuantity(quantity) > 0)) wrong.quantity = 'Enter a quantity greater than 0';
  else if (remainingQty != null && enteredOf(lines, line.productId) > remainingQty) wrong.quantity = `Only ${remainingQty} still to come on this order`;
  const rate = Number(purchaseRate);
  if (purchaseRate.trim() === '') wrong.purchaseRate = 'Enter the purchase rate, or 0 when it costs nothing';
  else if (!Number.isFinite(rate) || rate < 0) wrong.purchaseRate = 'The purchase rate is 0 or more';
  const expiry = line.expiry === 'NONE' ? '' : line.expiryDate.trim();
  if (expiry && !isValidDateString(expiry)) wrong.expiryDate = 'Choose the expiry date again';
  else if (!expiry && isPost && line.expiry === 'MANDATORY') wrong.expiryDate = 'Choose the expiry date before posting';
  if (!storageLocationId && !hasPlace) wrong.storageLocationId = 'Choose the storage area';
  const serial = serialised ? serialProblem(label, quantity, serials) : null;
  if (serial && !wrong.quantity) wrong.serialNumbers = serial;
  return wrong;
}

/** What is missing or wrong, by the fields of the form. An expiry date is asked for only where it is required, and only to post. `hasPlace`: the shop has a storage place to start with. */
export function receiptProblems(form: ReceiptForm, { today, isPost, hasPlace }: { today: string; isPost: boolean; hasPlace: boolean }): FieldErrors {
  const { shopId, grDate, supplierName, lines } = form;
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(grDate && grDate <= today ? {} : { grDate: grDate ? 'The receipt date cannot be in the future' : 'Choose a date' }),
    ...(supplierName.trim() ? {} : { supplierName: 'Supplier name is required' }),
    ...(lines.length > 0 ? {} : { lines: 'Add at least one product' }),
    ...Object.fromEntries(lines.flatMap((line, index) => Object.entries(lineProblems(line, lines, { isPost, hasPlace })).map(([name, said]) => [`lines.${index}.${name}`, said]))),
  };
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
  customFields?: Record<string, unknown>;
};

/** What is sent. The queue knows a document that it holds already by these very words, so their order stays as it is. */
export function receiptBody(form: ReceiptForm, options: { purchaseOrderId?: string; receiptType: 'FULL' | 'PARTIAL'; defaultLocationId: string; own: readonly CompanyField[] }): ReceiptBody {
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
    ...ownBody(options.own, form.own),
  };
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
      label: UNNAMED,
      quantity: text(item.quantity),
      uom: text(item.uom),
      purchaseRate: text(item.purchaseRate),
      storageLocationId: text(item.storageLocationId),
      expiryDate: text(item.expiryDate).slice(0, 10),
      batchNumber: text(item.batchNumber),
      serialised: Array.isArray(item.serialNumbers),
      serials: Array.isArray(item.serialNumbers) ? (item.serialNumbers as string[]) : [],
    })),
    own: answersSent(payload.customFields),
  };
}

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
  /** The rate that the order, or the saved receipt, gave the line. */
  orderRate?: string;
  /** Left out where that is the stock unit. */
  orderedIn?: OrderedIn;
  /** The one number that the website keeps beside the list. It has no field here, and goes back as it came. */
  serialNumber?: string;
};
/** The unit a line was ordered in, or entered in: 2 BOX at 600, of 12 each. On the form pieces are counted, and `asOrdered` turns them back. */
export type OrderedIn = { uom: string; size: number; units: number; rate: number };
/** What was scanned and is not on the order: it is told, and not received with it. */
export type OtherScan = { code: string; label: string; quantity: number };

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
  /** The lines of the order began empty and are counted up. An earlier build began with all of them full. */
  isCounted: boolean;
  others: OtherScan[];
  /** The answers to the company's own fields. */
  own: OwnAnswers;
};

/** What can be marked in a line, in the server's words (`lines` of the form). */
export const RECEIPT_LINE_MARKS = ['quantity', 'purchaseRate', 'expiryDate', 'batchNumber', 'storageLocationId', 'serialNumbers'] as const;

export const emptyReceipt = (shopId: string, today: string): ReceiptForm => ({
  shopId, grDate: today, receiptType: null, inwardShift: '', supplierName: '', supplierRef: '', remarks: '', lines: [], isCounted: false, others: [], own: {},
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
    isCounted: was.isCounted === true,
    others: Array.isArray(was.others) ? was.others : [],
    own: keptAnswers(was.own),
  };
}

/** Nothing is worth keeping yet. Against an order and in a correction only the lines count: the rest is filled in by itself. */
export const isEmptyReceipt = ({ lines, supplierName, remarks, supplierRef, own, orderId }: ReceiptForm, { isCorrection = false } = {}): boolean =>
  lines.length === 0 && (isCorrection || Boolean(orderId) || (!supplierName.trim() && !remarks.trim() && !supplierRef.trim() && Object.keys(own).length === 0));

const typedIn = ({ productId, quantity, purchaseRate, storageLocationId, expiryDate, batchNumber, serials = [] }: ReceiptLine) => [productId, quantity, purchaseRate, storageLocationId, expiryDate, batchNumber, serials];
/** The line that an order gives a product by itself. */
const ofOrder = (productId: string): string => `po-${productId}`;
/** A line of the order as the order has laid it: nobody has typed anything in it. */
const isAsLaid = ({ lineId, productId, quantity, purchaseRate, orderRate, storageLocationId, expiryDate, batchNumber, serials = [] }: ReceiptLine): boolean =>
  lineId === ofOrder(productId) && !quantity && purchaseRate === orderRate && !storageLocationId && !expiryDate && !batchNumber && serials.length === 0;
/**
 * Whether two lists of lines say the same of what a person types. What is read about a product or an order is none of that, and neither is a line
 * that only the order has laid: one list can have it and the other not.
 */
export function sameReceiptLines(one: readonly ReceiptLine[], other: readonly ReceiptLine[]): boolean {
  const written = (lines: readonly ReceiptLine[]) => JSON.stringify(lines.filter((line) => !isAsLaid(line)).map(typedIn));
  return written(one) === written(other);
}

/** Another shop has storage places of its own. */
export const withReceivingShop = ({ lines }: ReceiptForm, shopId: string): Partial<ReceiptForm> => ({ shopId, lines: lines.map((line) => ({ ...line, storageLocationId: '' })) });

/** A product without a purchase price leaves the rate empty, so that it is asked for: with 0 the stock would stand in the books at no value. */
export function rateOf(price: unknown): string {
  const rate = Number(price);
  return Number.isFinite(rate) && rate > 0 ? String(rate) : '';
}

/** What a saved line says of the unit it was entered in, where that is not the stock unit. Its numbers can come as text. */
export type Entered = { entryUom?: string | null; entryQuantity?: number | string | null; entryRate?: number | string | null };
/** `pieces`: what the line comes to in the stock unit. */
export function orderedIn(pieces: number | string, { entryUom, entryQuantity, entryRate }: Entered): OrderedIn | undefined {
  const [all, units, rate] = [Number(pieces), Number(entryQuantity ?? 0), Number(entryRate ?? NaN)];
  return entryUom && all > 0 && units > 0 && Number.isFinite(rate) ? { uom: entryUom, size: all / units, units, rate } : undefined;
}

/** What a receipt reads of the order it is against. */
export type OrderToReceive = {
  id: string;
  shopId: string;
  supplier: string;
  remarks: string | null;
  items: readonly ({ productId: string; orderQty: number; rate: number; lineDescription: string | null; product?: { productCode: string; description: string; uom?: string } } & Entered)[];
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

type QueuedDocument = { id: string; path: string; state: string; payload: Record<string, unknown>; form?: unknown };
/**
 * What a document in the queue of the phone brings of an order, in the stock unit, or null when it is no receipt against one. A finished row does not say it any
 * more. What is sent can be in boxes, so the pieces are those of the form that is kept with it.
 */
export function receivedIn({ path, payload, form }: Pick<QueuedDocument, 'path' | 'payload' | 'form'>): { orderId: string; items: { productId: string; quantity: number }[] } | null {
  const { purchaseOrderId, items } = payload as { purchaseOrderId?: unknown; items?: unknown };
  if (path !== '/goods-receipts' || typeof purchaseOrderId !== 'string' || !purchaseOrderId || !Array.isArray(items)) return null;
  const sent = items as { productId: string; quantity: unknown }[];
  const { lines } = (form ?? {}) as { lines?: unknown };
  const counted = Array.isArray(lines) ? sentLines(lines as ReceiptLine[], true) : [];
  const isOfForm = counted.length === sent.length && sent.every(({ productId }, index) => counted[index].productId === productId);
  return { orderId: purchaseOrderId, items: sent.map(({ productId, quantity }, index) => ({ productId, quantity: (isOfForm ? parseQuantity(counted[index].quantity) : Number(quantity)) || 0 })) };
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

type OrderedItem = OrderToReceive['items'][number];
/** What is still to come, a row for each product: the first line of the order stands for all of its product. */
function openItems({ items }: OrderToReceive, left: ReadonlyMap<string, number>): { item: OrderedItem; stillToCome: number }[] {
  const seen = new Set<string>();
  return items.flatMap((item) => {
    const stillToCome = left.get(item.productId) ?? 0;
    if (stillToCome <= 0 || seen.has(item.productId)) return [];
    seen.add(item.productId);
    return [{ item, stillToCome }];
  });
}
/** The unit that a line of the order was ordered in, at its rate without GST. */
function unitOf({ remarks }: OrderToReceive, item: OrderedItem): OrderedIn | undefined {
  const unit = orderedIn(item.orderQty, item);
  return unit && { ...unit, rate: receiptRate(remarks, item.productId, unit.rate, 4) };
}
const nameOfItem = ({ product, lineDescription }: OrderedItem): string => lineName({ productCode: product?.productCode ?? '', description: product?.description ?? lineDescription ?? '' });

/** The order laid over the form: its shop, its supplier, and an empty line for each product that is still to come, to be counted up. `left`: less what waits on the phone. */
export function orderLaidOver(order: OrderToReceive, left: ReadonlyMap<string, number> = leftOnOrder(order)): Pick<ReceiptForm, 'shopId' | 'supplierName' | 'orderId' | 'lines'> {
  const lines = openItems(order, left).map(({ item, stillToCome }): ReceiptLine => {
    const { productId, rate, product } = item;
    // MRP pricing: the order's rate includes GST, which is not part of stock value, so the receipt starts without it (as on the web).
    const purchaseRate = String(receiptRate(order.remarks, productId, Number(rate ?? 0)));
    const unit = unitOf(order, item);
    return {
      lineId: ofOrder(productId),
      productId,
      label: nameOfItem(item),
      quantity: '',
      // The product's own unit. 'UNIT' only where an answer has none: it is then read from the product.
      uom: product?.uom || 'UNIT',
      purchaseRate,
      orderRate: purchaseRate,
      ...(unit ? { orderedIn: unit } : {}),
      storageLocationId: '',
      expiryDate: '',
      batchNumber: '',
      remainingQty: stillToCome,
      serials: [],
    };
  });
  return { shopId: order.shopId, supplierName: order.supplier, orderId: order.id, lines };
}

/**
 * The lines, and after them those of the order that are not there, empty: a corrected receipt and a saved draft hold only what came, and the next scan would say
 * "Not on this order". After them, as what the server has refused is marked by the place of its line.
 */
export function withRestOfOrder(lines: ReceiptLine[], order: OrderToReceive, left: ReadonlyMap<string, number> = leftOnOrder(order)): ReceiptLine[] {
  const there = new Set(lines.map(({ productId }) => productId));
  // Asked at each letter that is typed, and hardly ever is one missing.
  if (openItems(order, left).every(({ item }) => there.has(item.productId))) return lines;
  return [...lines, ...orderLaidOver(order, left).lines.filter(({ productId }) => !there.has(productId))];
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

const isNothing = (quantity: string): boolean => !quantity.trim() || parseQuantity(quantity) === 0;
/** The lines that are received. Against an order one with nothing in it, or 0, has not come. */
export const sentLines = (lines: readonly ReceiptLine[], isForOrder: boolean): ReceiptLine[] => (isForOrder ? lines.filter(({ quantity }) => parseQuantity(quantity) > 0) : [...lines]);
/** Where a line of the request stands in the form: the server counts only the lines that were sent. */
export function placeOfReceived(lines: readonly ReceiptLine[], index: number, isForOrder: boolean): number {
  const line = sentLines(lines, isForOrder)[index];
  return line === undefined ? index : lines.indexOf(line);
}
/** Something of what came is typed, and not how many. */
export const isHalfTyped = ({ quantity, batchNumber, expiryDate, serials = [] }: ReceiptLine): boolean => !quantity.trim() && (batchNumber.trim() !== '' || expiryDate !== '' || serials.length > 0);
/** All of it has come meanwhile, and nothing of it is entered: there is nothing to do in this line. */
export const isOver = (line: ReceiptLine): boolean => line.remainingQty !== undefined && line.remainingQty <= 0 && isNothing(line.quantity) && !isHalfTyped(line);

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

export const withOther = (others: readonly OtherScan[], scan: OtherScan): OtherScan[] =>
  others.some(({ code }) => code === scan.code) ? others.map((other) => (other.code === scan.code ? { ...other, quantity: addQuantity(other.quantity, scan.quantity) } : other)) : [...others, scan];

/** What is said of goods that were not added. `entered`: how many of it are on the form. `isWaiting`: another receipt on this phone has the rest. */
export function notAddedWords({ kind, left }: Extract<ScanOutcome, { left: number }>, { code, quantity, entered, isWaiting }: { code: string; quantity: number; entered: number; isWaiting: boolean }): string {
  if (kind === 'too-many') return `${code}: only ${left} still to come, and this pack holds ${quantity}. Type the quantity.`;
  if (isWaiting && entered === 0) return `${code}: all that is still to come waits on this phone already, in another receipt.`;
  if (kind === 'not-on-order') return `Not on this order: ${code}`;
  return `${entered > 0 ? `All ${entered} of ${code} are entered.` : `All of ${code} has come already.`} The order has no more. Keep the rest apart: receive it without the order, or have the order changed.`;
}

/** What came is typed by hand: as many as the order still waits for. `filled`: what was put into which line, to take it out again. */
export type Filled = { lines: ReceiptLine[]; filled: ReadonlyMap<string, string> };
/** "All came": fills what is left into the line `only`, or into every line with nothing in it. Two lines of one product share what is left. */
export function withAllCame(lines: readonly ReceiptLine[], only?: string): Filled {
  const filled = new Map<string, string>();
  const now = [...lines];
  now.forEach((line, at) => {
    const isAsked = only === undefined ? !line.quantity.trim() : line.lineId === only;
    if (!isAsked || line.remainingQty === undefined) return;
    const rest = addQuantity(line.remainingQty, -enteredOf(now.filter((other) => other !== line), line.productId));
    if (rest <= 0) return;
    filled.set(line.lineId, String(rest));
    now[at] = { ...line, quantity: String(rest) };
  });
  return { lines: now, filled };
}
/** Takes out again what was filled in, but for what somebody has changed since. */
export const withoutFilled = (lines: readonly ReceiptLine[], filled: Filled['filled']): ReceiptLine[] =>
  lines.map((line) => (filled.has(line.lineId) && filled.get(line.lineId) === line.quantity ? { ...line, quantity: '' } : line));

/** Takes a line out. The only one that a product of an order has is emptied in its place, as the next scan looks for it. */
export function withoutReceiptLine(lines: readonly ReceiptLine[], lineId: string, isForOrder: boolean): ReceiptLine[] {
  const line = lines.find((one) => one.lineId === lineId);
  if (!line || !isForOrder || lines.some((one) => one !== line && one.productId === line.productId)) return lines.filter((one) => one !== line);
  const empty: ReceiptLine = { ...line, quantity: '', purchaseRate: line.orderRate ?? line.purchaseRate, storageLocationId: '', expiryDate: '', batchNumber: '', serials: [], serialNumber: undefined };
  return lines.map((one) => (one === line ? empty : one));
}
/** Back to where it was, or in place of what it was emptied to. */
export const withReceiptLineBack = (lines: readonly ReceiptLine[], line: ReceiptLine, at: number): ReceiptLine[] =>
  lines.some(({ lineId }) => lineId === line.lineId) ? lines.map((one) => (one.lineId === line.lineId ? line : one)) : [...lines.slice(0, at), line, ...lines.slice(at)];

/** A second line of the same product, for another batch, right under the first. */
export function splitLine(lines: ReceiptLine[], lineId: string): ReceiptLine[] {
  const at = lines.findIndex((l) => l.lineId === lineId);
  if (at < 0) return lines;
  const copy: ReceiptLine = { ...lines[at]!, lineId: newLineId(), quantity: '', batchNumber: '', expiryDate: '', serials: [], serialNumber: undefined };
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

/** `isForOrder`: a line with nothing in it is one that has not come. */
type ProblemRules = { isPost: boolean; hasPlace: boolean; isForOrder?: boolean };
function lineProblems(line: ReceiptLine, lines: readonly ReceiptLine[], { isPost, hasPlace, isForOrder = false }: ProblemRules): FieldErrors {
  const wrong: FieldErrors = {};
  const { quantity, purchaseRate, remainingQty, serialised, serials = [], label, storageLocationId } = line;
  if (isForOrder && isNothing(quantity)) return isHalfTyped(line) ? { quantity: 'Enter how many came, or 0' } : {};
  if (!(parseQuantity(quantity) > 0)) wrong.quantity = isForOrder ? 'Enter how many came, or 0' : 'Enter a quantity greater than 0';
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
export function receiptProblems(form: Pick<ReceiptForm, 'shopId' | 'grDate' | 'supplierName' | 'lines'>, { today, ...rules }: { today: string } & ProblemRules): FieldErrors {
  const { shopId, grDate, supplierName, lines } = form;
  const ofLines = Object.fromEntries(lines.flatMap((line, index) => Object.entries(lineProblems(line, lines, rules)).map(([name, said]) => [`lines.${index}.${name}`, said])));
  const nothing = rules.isForOrder ? 'Scan or type what came' : 'Add at least one product';
  return {
    ...(shopId ? {} : { shopId: 'Choose the shop' }),
    ...(grDate && grDate <= today ? {} : { grDate: grDate ? 'The receipt date cannot be in the future' : 'Choose a date' }),
    ...(supplierName.trim() ? {} : { supplierName: 'Supplier name is required' }),
    ...(sentLines(lines, rules.isForOrder === true).length > 0 || Object.keys(ofLines).length > 0 ? {} : { lines: nothing }),
    ...ofLines,
  };
}

/** What a line that came still needs before it can be posted, in a word, or null. */
export function neededBy(line: ReceiptLine): string | null {
  const { quantity, expiry, expiryDate, serialised, serials = [], label } = line;
  if (!(parseQuantity(quantity) > 0)) return null;
  const needs = [...(expiry === 'MANDATORY' && !expiryDate.trim() ? ['expiry date'] : []), ...(serialised && serialProblem(label, quantity, serials) !== null ? ['serial numbers'] : [])];
  return needs.length > 0 ? needs.join(', ') : null;
}

/** How many of the products that are still to come have something entered. */
export function countedProducts(lines: readonly ReceiptLine[], left: ReadonlyMap<string, number>): { counted: number; all: number } {
  const open = [...left].filter(([, remaining]) => remaining > 0);
  return { counted: open.filter(([productId]) => enteredOf(lines, productId) > 0).length, all: open.length };
}

/** `lineId`: the line on the form, or null for a product that has none. */
export type ReviewRow = { key: string; lineId: string | null; label: string; text: string };
export type ReceiptReview = { inFull: number; short: ReviewRow[]; notCounted: ReviewRow[]; needed: ReviewRow[] };
/** The delivery held against all that the order still waits for, also where somebody has taken its line out. */
export function reviewOf(lines: readonly ReceiptLine[], order: OrderToReceive, left: ReadonlyMap<string, number>): ReceiptReview {
  const review: ReceiptReview = { inFull: 0, short: [], notCounted: [], needed: [] };
  for (const { item, stillToCome } of openItems(order, left)) {
    const { productId, product } = item;
    const line = lines.find((one) => one.productId === productId);
    const entered = enteredOf(lines, productId);
    if (entered >= stillToCome) review.inFull += 1;
    else (entered > 0 ? review.short : review.notCounted).push({ key: productId, lineId: line?.lineId ?? null, label: line?.label ?? nameOfItem(item), text: `${entered} of ${stillToCome} ${line?.uom ?? product?.uom ?? ''}`.trim() });
  }
  review.needed = lines.flatMap((line) => {
    const text = neededBy(line);
    return text === null ? [] : [{ key: line.lineId, lineId: line.lineId, label: line.label, text }];
  });
  return review;
}
/** All of the order is in and nothing is missing, so there is nothing to look at before it is posted. */
export const isAllThere = ({ short, notCounted, needed }: ReceiptReview, others: readonly OtherScan[]): boolean => short.length + notCounted.length + needed.length + others.length === 0;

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
  items: ReceiptItem[];
  customFields?: Record<string, unknown>;
};
export type ReceiptItem = {
  productId: string;
  quantity: number;
  uom: string;
  purchaseRate: number;
  storageLocationId: string;
  expiryDate?: string;
  batchNumber?: string;
  serialNumbers?: string[];
  serialNumber?: string;
};

const CLOSE = 1e-6;
/**
 * What is sent of the pieces on a line. One that was ordered in boxes goes in boxes, at the rate of a box, where it comes to whole ones and nobody has touched
 * the rate: 12 pieces at 8.33 are not worth the 100 of the box. Part of a box goes only where all of the line was ordered or saved so, as 2.5 of them.
 */
export function asOrdered({ quantity, uom, purchaseRate, orderRate, orderedIn: unit }: Pick<ReceiptLine, 'quantity' | 'uom' | 'purchaseRate' | 'orderRate' | 'orderedIn'>): Pick<ReceiptItem, 'quantity' | 'uom' | 'purchaseRate'> {
  const pieces = { quantity: parseQuantity(quantity), uom, purchaseRate: Number(purchaseRate) };
  if (!unit || orderRate === undefined || pieces.purchaseRate !== Number(orderRate) || !(pieces.quantity > 0)) return pieces;
  const exact = pieces.quantity / unit.size;
  const units = [Math.round(exact), unit.units].find((many) => many > 0 && Math.abs(many - exact) < CLOSE);
  return units === undefined || addQuantity(units * unit.size, 0) !== pieces.quantity ? pieces : { quantity: units, uom: unit.uom, purchaseRate: unit.rate };
}
/**
 * Lines that were saved in pieces, with the boxes of their order: counted on from 13 to 24 they come to whole ones. Not where a line would go back otherwise
 * than it was saved, although nobody has touched it, nor at another rate than that of the order.
 */
export function withOrderedUnits(lines: readonly ReceiptLine[], order: OrderToReceive): ReceiptLine[] {
  return lines.map((line) => {
    const item = line.orderedIn ? undefined : order.items.find(({ productId }) => productId === line.productId);
    const unit = item && unitOf(order, item);
    if (!item || !unit) return line;
    const orderRate = String(receiptRate(order.remarks, item.productId, Number(item.rate)));
    if (Number(orderRate) !== Number(line.purchaseRate)) return line;
    const next: ReceiptLine = { ...line, orderRate, orderedIn: unit };
    return asOrdered(next).uom === unit.uom ? line : next;
  });
}
/** "1 BOX of 12", or null for a line that goes in pieces. */
export function boxWords(line: ReceiptLine): string | null {
  const { orderedIn: unit } = line;
  const { quantity, uom } = asOrdered(line);
  return unit && unit.size > 1 && uom === unit.uom ? `${quantity} ${uom} of ${addQuantity(unit.size, 0)}` : null;
}
/** What the line comes to in money, as it is sent. */
export function lineValue(line: ReceiptLine): number {
  const { quantity, purchaseRate } = asOrdered(line);
  return (quantity || 0) * (purchaseRate || 0);
}

/** One line as it is sent, its parts in this order. */
export function receiptItem(line: ReceiptLine, defaultLocationId: string): ReceiptItem {
  const { productId, storageLocationId, serialised, serials = [], serialNumber } = line;
  const expiry = line.expiry === 'NONE' ? '' : line.expiryDate.trim();
  const batch = line.batchNumber.trim();
  return {
    productId,
    ...asOrdered(line),
    storageLocationId: storageLocationId || defaultLocationId,
    ...(expiry ? { expiryDate: expiry } : {}),
    ...(batch ? { batchNumber: batch } : {}),
    // Numbers that are there stay also once serial numbers are switched off.
    ...(serialised || serials.length > 0 ? { serialNumbers: serials } : {}),
    ...(serialNumber ? { serialNumber } : {}),
  };
}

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
    items: sentLines(form.lines, order !== undefined).map((line) => receiptItem(line, options.defaultLocationId)),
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
    // Its lines are full, and not counted up from nothing.
    isCounted: false,
    others: [],
    own: answersSent(payload.customFields),
  };
}

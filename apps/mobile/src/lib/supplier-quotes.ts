/**
 * What suppliers were asked for prices of, and what they have answered: which quote is the cheapest, and how one of them becomes the lines of a normal purchase
 * order. Lines are known by that of the request and not by their product, which can stand there twice. Pure rules, tested in supplier-quotes.test.ts.
 */
import type { QuoteRequestAnswer, SupplierQuoteAnswer } from '@/contracts/quote-request';
import { dayText } from '@/lib/format';
import type { Status } from '@/lib/kit/status';
import { lineFromProduct, type PoLineDraft, type PoProduct } from '@/lib/po-form';
import { addQuantity } from '@/lib/scan-add';

export type QuoteRequest = {
  id: string;
  number: string;
  title: string;
  shopId: string;
  shopName: string;
  deadline: string | null;
  /** DRAFT, or POSTED once it was sent. */
  status: string;
  isClosed: boolean;
  suppliers: { id: string; name: string }[];
  items: { id: string; name: string; quantity: number; uom: string }[];
  /** How much of each line can still be ordered, by its id. */
  left: ReadonlyMap<string, number>;
  ordersMade: number;
  /** The server takes no more orders than the request has lines. */
  mostOrders: number;
};
export type SupplierQuote = {
  id: string;
  supplierId: string;
  supplierName: string;
  status: string;
  /** How many days it takes them, when they have said so. */
  days: number | null;
  lines: { id: string; rfqItemId: string | null; productId: string | null; name: string; quantity: number; uom: string; price: number; value: number }[];
};

const text = (value: unknown): string => (typeof value === 'string' ? value : '');
const number = (value: unknown): number => (Number.isFinite(Number(value ?? 0)) ? Number(value ?? 0) : 0);

/** Only what the phone shows: the server sends the whole record of each supplier along. */
export function toQuoteRequest(raw: unknown): QuoteRequest {
  const { id, rfqNumber, title, shopId, shop, deadline, status, closedAt, suppliers = [], items = [], fulfillment } = raw as QuoteRequestAnswer;
  const counted = fulfillment?.lines ?? [];
  return {
    id: text(id), number: text(rfqNumber), title: text(title), shopId: text(shopId), shopName: text(shop?.shopName), deadline: deadline ?? null, status: text(status), isClosed: Boolean(closedAt),
    suppliers: suppliers.map(({ supplierId, supplier }) => ({ id: text(supplierId), name: text(supplier?.supplierName) })),
    items: items.map((item) => ({ id: item.id, name: item.description || item.product?.description || 'Item', quantity: number(item.quantity), uom: text(item.uom) })),
    // An older server leaves the small errors of adding decimals in it.
    left: new Map(counted.map(({ rfqItemId, remainingQty }) => [rfqItemId, addQuantity(0, number(remainingQty))])),
    ordersMade: fulfillment?.posCreated ?? 0,
    mostOrders: fulfillment?.maxPos ?? items.length,
  };
}

/** "Lead time: 3 days", as the supplier's portal writes it into the notes, and the website reads it. */
export function daysIn(notes: string | null | undefined): number | null {
  const found = /Lead time:\s*(\d+)\s*days/i.exec(notes ?? '');
  return found ? Number(found[1]) : null;
}

export function toSupplierQuote(raw: unknown): SupplierQuote {
  const { id, status, notes, supplier, items = [] } = raw as SupplierQuoteAnswer;
  return {
    id: text(id), supplierId: text(supplier?.id), supplierName: text(supplier?.supplierName), status: text(status), days: daysIn(notes),
    lines: items.map((item) => ({
      id: item.id, rfqItemId: item.rfqItemId, productId: item.productId, name: item.description || item.product?.description || 'Item', quantity: number(item.quantity), uom: text(item.uom), price: number(item.unitPrice), value: number(item.lineValue),
    })),
  };
}

/** As the website counts them: only those that were sent, and say something. */
export const sentQuotes = (quotes: readonly SupplierQuote[]): SupplierQuote[] => quotes.filter(({ status, lines }) => status === 'POSTED' && lines.length > 0);
/** Who was asked and has not answered. */
export const notAnswered = ({ suppliers }: QuoteRequest, quotes: readonly SupplierQuote[]): string[] => suppliers.filter(({ id }) => !quotes.some(({ supplierId }) => supplierId === id)).map(({ name }) => name);

const isSameUnit = (one: string, other: string): boolean => one.trim().toUpperCase() === other.trim().toUpperCase();
export const totalOf = ({ lines }: SupplierQuote): number => Math.round(lines.reduce((sum, { value }) => sum + value, 0) * 100) / 100;
/** They have a price for everything that was asked for, and for as much of it in the same unit. */
export const isWhole = (quote: SupplierQuote, { items }: QuoteRequest): boolean =>
  items.length > 0 && items.every((item) => quote.lines.some(({ rfqItemId, quantity, uom, price }) => rfqItemId === item.id && price > 0 && isSameUnit(uom, item.uom) && addQuantity(quantity, -item.quantity) === 0));

const lowest = (amounts: readonly number[]): number => Math.min(...amounts);
/** The cheapest of those who quoted everything: one with a product missing is cheaper for that alone. Nobody is marked where there is nobody to compare with. */
export function lowestQuotes(request: QuoteRequest, quotes: readonly SupplierQuote[]): ReadonlySet<string> {
  const whole = quotes.filter((quote) => isWhole(quote, request));
  if (quotes.length < 2 || whole.length === 0) return new Set();
  const least = lowest(whole.map(totalOf));
  return new Set(whole.filter((quote) => totalOf(quote) === least).map(({ id }) => id));
}
/** The lowest price of each line, where two or more have one: by the ids of the quoted lines. */
export function lowestLines({ items }: QuoteRequest, quotes: readonly SupplierQuote[]): ReadonlySet<string> {
  return new Set(items.flatMap((item) => {
    const prices = quotes.flatMap(({ lines }) => lines.filter(({ rfqItemId, price, uom }) => rfqItemId === item.id && price > 0 && isSameUnit(uom, item.uom)));
    const least = lowest(prices.map(({ price }) => price));
    return prices.length < 2 ? [] : prices.filter(({ price }) => price === least).map(({ id }) => id);
  }));
}

/** How a request stands, in one word. */
export function requestStatus({ status, isClosed, left, ordersMade }: QuoteRequest): Status {
  const isOrdered = left.size > 0 && [...left.values()].every((quantity) => quantity === 0);
  if (isOrdered) return { label: 'Ordered', tone: 'success' };
  if (isClosed) return { label: 'Closed', tone: 'default' };
  if (status === 'DRAFT') return { label: 'Not sent', tone: 'warning' };
  return ordersMade > 0 ? { label: 'Partly ordered', tone: 'info' } : { label: 'Waiting for quotes', tone: 'info' };
}
/** "Prices for rice · 3 suppliers · 5 products · answers until 10 Jan 2027" */
export function requestText({ title, suppliers, items, deadline, isClosed }: QuoteRequest, shop?: string): string {
  const many = (count: number, word: string) => `${count} ${word}${count === 1 ? '' : 's'}`;
  return [title, many(suppliers.length, 'supplier'), many(items.length, 'product'), deadline && !isClosed ? `answers until ${dayText(deadline)}` : null, shop].filter(Boolean).join(' · ');
}
export const matchesSearch = ({ number: name, title, suppliers }: QuoteRequest, search: string): boolean =>
  [name, title, ...suppliers.map((supplier) => supplier.name)].some((word) => word.toLowerCase().includes(search.trim().toLowerCase()));

/** Why nothing can be ordered from it any more, or null. */
export function whyNotOrdered({ number: name, status, isClosed, left, ordersMade, mostOrders }: QuoteRequest): string | null {
  if (status !== 'POSTED') return `${name} was not sent to the suppliers yet.`;
  if ([...left.values()].every((quantity) => quantity === 0)) return `Everything on ${name} is ordered.`;
  if (isClosed) return `${name} is closed.`;
  // The server counts the orders too, whatever is left.
  return ordersMade >= mostOrders ? `${name} has as many orders as it has products, so no more can be made from it. Order the rest without it.` : null;
}

/** How much of each line can be ordered from this quote: what they have offered, and no more than what is left. */
export const leftFrom = (quote: SupplierQuote, { left }: QuoteRequest): ReadonlyMap<string, number> =>
  new Map(quote.lines.flatMap(({ rfqItemId, quantity }): [string, number][] => {
    const most = rfqItemId ? Math.min(quantity, left.get(rfqItemId) ?? 0) : 0;
    return rfqItemId && most > 0 ? [[rfqItemId, most]] : [];
  }));

/**
 * The lines of the order, and in a sentence each what had to be left out. The price is that of the supplier; the GST is that of the product. Where the request, the
 * quote and the stock are not all in one unit the line is left out: the server compares the bare numbers, and 5 boxes would pass for 5 pieces.
 */
export function quotedLines(quote: SupplierQuote, request: QuoteRequest, products: ReadonlyMap<string, PoProduct & { isActive: boolean }>): { lines: PoLineDraft[]; leftOut: string[] } {
  const left = leftFrom(quote, request);
  const lines: PoLineDraft[] = [];
  const leftOut: string[] = [];
  for (const { rfqItemId, productId, name, uom, price } of quote.lines) {
    const most = left.get(rfqItemId ?? '') ?? 0;
    const asked = request.items.find(({ id }) => id === rfqItemId);
    const product = products.get(productId ?? '');
    if (rfqItemId && most === 0) continue;
    if (!rfqItemId || !productId) leftOut.push(`${name}: it is no product of yours, so order it on the website.`);
    else if (!product?.isActive) leftOut.push(`${name}: it is switched off, or could not be read.`);
    else if (!isSameUnit(uom, product.uom)) leftOut.push(`${name}: quoted in ${uom}, and kept in ${product.uom}. Order it on the website.`);
    else if (asked && !isSameUnit(uom, asked.uom)) leftOut.push(`${name}: quoted in ${uom}, and asked for in ${asked.uom}. Order it on the website.`);
    else if (price > 0) lines.push({ ...lineFromProduct(product, request.shopId, `quote-${rfqItemId}`), orderQty: String(most), rate: String(price), rfqItemId, most, lineDescription: name });
    else leftOut.push(`${name}: they gave no price.`);
  }
  return { lines, leftOut };
}

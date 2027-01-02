import type { OwnAnswers, StoredFields } from '@/lib/company-fields';
import { lineProblems, orderItems, type LineTaxes, type OrderItem, type SaleLineDraft } from '@/lib/documents/sale-lines';
import type { FieldErrors } from '@/lib/errors';
import { documentStatus } from '@/lib/kit/document-status';
import { storedAnswers } from '@/lib/kit/own-answers';

/**
 * Changing an order or a quote that is saved: its record as the values of a form, what is sent of what was changed, and whether the
 * record stands as asked. A line goes back with everything that the form does not show, or a change of the quantity would also
 * change its GST or its unit. Pure rules, tested in edit-draft.test.ts.
 */

/** A saved line, as far as its change needs it. */
export type SavedLine = {
  id: string;
  productId: string;
  /** In the unit that the product is kept in. */
  quantity: number;
  uom?: string;
  unitPrice: number;
  /** As it was entered, where that was another unit: 2 BOX at 600 for 24 pieces at 50. */
  entry?: { uom: string; quantity: number; rate: number } | null;
  discountAmount?: number;
  isFree?: boolean;
  taxes?: LineTaxes;
  product?: { productCode: string; description: string } | null;
};

const num = (value: unknown): number => {
  const number = Number(value ?? 0);
  return Number.isFinite(number) ? number : 0;
};

/** What a line of the server holds beside what the pages show. Its numbers come as text. */
export function savedParts(raw: Record<string, unknown>): Pick<SavedLine, 'entry' | 'discountAmount' | 'isFree' | 'taxes'> {
  const { entryUom, entryQuantity, entryRate } = raw;
  return {
    entry: typeof entryUom === 'string' && entryUom !== '' ? { uom: entryUom, quantity: num(entryQuantity), rate: num(entryRate) } : null,
    discountAmount: num(raw.discountAmount),
    isFree: raw.isFree === true,
    // A quote has no GST of its own.
    ...('igstRate' in raw ? { taxes: { cgstRate: num(raw.cgstRate), sgstRate: num(raw.sgstRate), igstRate: num(raw.igstRate), cessRate: num(raw.cessRate), cessPerUnit: num(raw.cessPerUnit) } } : {}),
  };
}

const TYPED_DECIMALS = 3;
const decimalsOf = (value: number) => String(value).split('.')[1]?.length ?? 0;

/** A saved line in the editor, as it was entered. Its key is its id. */
export function lineOf({ id, productId, quantity, uom, unitPrice, entry, discountAmount, isFree, taxes, product }: SavedLine): SaleLineDraft {
  const entered = entry ?? { uom, quantity, rate: unitPrice };
  const decimals = decimalsOf(entered.quantity);
  return {
    key: id,
    productId,
    label: product ? `${product.productCode} — ${product.description}` : 'Product',
    uom: entered.uom,
    quantity: String(entered.quantity),
    unitPrice: String(entered.rate),
    discount: discountAmount ? String(discountAmount) : '',
    gstRate: '',
    ...(isFree ? { isFree } : {}),
    ...(entry ? { isOtherUnit: true } : {}),
    ...(taxes ? { taxes } : {}),
    ...(decimals > TYPED_DECIMALS ? { decimals } : {}),
  };
}

const day = (date: string | null | undefined) => (date ?? '').slice(0, 10);

/** The fields of an order that can be changed. Its customer and its shop stay. */
export type OrderEdit = { orderDate: string; expectedDate: string; remarks: string; lines: SaleLineDraft[]; own: OwnAnswers };
type SavedOrder = { orderDate: string; expectedDate: string | null; remarks: string | null; items: readonly SavedLine[]; customFields?: StoredFields };
export const orderEdit = ({ orderDate, expectedDate, remarks, items, customFields }: SavedOrder): OrderEdit => ({
  orderDate: day(orderDate), expectedDate: day(expectedDate), remarks: remarks ?? '', lines: items.map(lineOf), own: storedAnswers(customFields),
});

export type QuoteEdit = { quoteDate: string; validUntil: string; remarks: string; lines: SaleLineDraft[] };
type SavedQuote = { quoteDate: string; validUntil: string | null; remarks: string | null; items?: readonly SavedLine[] };
export const quoteEdit = ({ quoteDate, validUntil, remarks, items = [] }: SavedQuote): QuoteEdit => ({
  quoteDate: day(quoteDate), validUntil: day(validUntil), remarks: remarks ?? '', lines: items.map(lineOf),
});

export type OrderPatch = { orderDate?: string; expectedDate?: string | null; remarks?: string; items?: OrderItem[]; customFields?: Record<string, unknown> };
export type QuoteItem = Pick<OrderItem, 'productId' | 'quantity' | 'unitPrice' | 'uom' | 'isFree'>;
export type QuotePatch = { quoteDate?: string; validUntil?: string | null; remarks?: string; items?: QuoteItem[] };

/** A quote knows no discount and no GST in its lines, and the server refuses them there. */
export const quoteItems = (items: readonly OrderItem[]): QuoteItem[] =>
  items.map(({ productId, quantity, unitPrice, uom, isFree }) => ({ productId, quantity, unitPrice, ...(uom ? { uom } : {}), ...(isFree ? { isFree } : {}) }));

/**
 * What is sent of a changed order: only what was changed, and all of the lines as soon as one is another. A day that was taken out goes
 * as null. Without the company's own fields, which `ownBody` adds.
 */
export function orderPatch({ orderDate, expectedDate, remarks, lines }: Partial<OrderEdit>): OrderPatch {
  const items = lines && orderItems(lines).items;
  return {
    ...(orderDate ? { orderDate } : {}),
    ...(expectedDate !== undefined ? { expectedDate: expectedDate || null } : {}),
    ...(remarks !== undefined ? { remarks } : {}),
    ...(items ? { items } : {}),
  };
}

export function quotePatch({ quoteDate, validUntil, remarks, lines }: Partial<QuoteEdit>): QuotePatch {
  const items = lines && orderItems(lines).items;
  return {
    ...(quoteDate ? { quoteDate } : {}),
    ...(validUntil !== undefined ? { validUntil: validUntil || null } : {}),
    ...(remarks !== undefined ? { remarks } : {}),
    ...(items ? { items: quoteItems(items) } : {}),
  };
}

/** Only other lines make another total. Null while they are as they were, or while something is missing in them. */
export const previewOfChange = ({ items, orderDate, quoteDate }: { items?: readonly QuoteItem[]; orderDate?: string; quoteDate?: string }): object | null =>
  items ? { ...(orderDate ? { orderDate } : {}), ...(quoteDate ? { quoteDate } : {}), items } : null;

/** What is wrong in the lines. Lines that nobody has changed are not looked at: the server took them once. */
export function changedLineProblems(lines: readonly SaleLineDraft[] | undefined, arePriced: boolean): FieldErrors {
  if (!lines) return {};
  return lines.length > 0 ? lineProblems(lines, { needsPrice: arePriced }) : { lines: 'Add at least one product' };
}

const typedNumber = (value: string | undefined) => {
  const text = (value ?? '').replace(/,/g, '').trim();
  return text === '' ? null : Number(text);
};
/** As many decimals as the server keeps of a price. */
const PRICE_DECIMALS = 2;
/** Of an order on the guest house template, and of a line in another unit, which stays as it was entered. */
const FINE_DECIMALS = 4;
/** What makes two lines the same, whatever their ids: the server gives new ones at each save. */
function contentOf({ productId, uom, quantity, unitPrice, defaultPrice, discount, isOtherUnit, isFree = false }: SaleLineDraft, isFine = false): string {
  const decimals = isFine || isOtherUnit ? FINE_DECIMALS : PRICE_DECIMALS;
  const price = isFree ? 0 : (typedNumber(unitPrice) ?? typedNumber(defaultPrice));
  return JSON.stringify([productId, (uom ?? '').toLowerCase(), typedNumber(quantity)?.toFixed(4), price?.toFixed(decimals), (typedNumber(discount) ?? 0).toFixed(2), isFree]);
}
const rateOf = ({ cgstRate, sgstRate, igstRate }: LineTaxes) => cgstRate + sgstRate + igstRate;
/** A line that was added here goes without a rate, and the server gives it that of its product. */
const isSameTax = (one: LineTaxes | undefined, other: LineTaxes | undefined) =>
  !one || !other || (Math.abs(rateOf(one) - rateOf(other)) < 0.001 && one.cessRate === other.cessRate && one.cessPerUnit === other.cessPerUnit);

/** For `stands` of hooks/use-edit-form. An order keeps the order of its lines. `isFine`: the company is on the guest house template. */
export const sameOrderLines = (one: readonly SaleLineDraft[], other: readonly SaleLineDraft[], isFine = false): boolean =>
  one.length === other.length && one.every((line, index) => contentOf(line, isFine) === contentOf(other[index], isFine) && isSameTax(line.taxes, other[index].taxes));

/** The lines of a quote come in any order. */
export const sameQuoteLines = (one: readonly SaleLineDraft[], other: readonly SaleLineDraft[]): boolean =>
  JSON.stringify(one.map((line) => contentOf(line)).sort()) === JSON.stringify(other.map((line) => contentOf(line)).sort());

/** Where no price was typed, the one that the server had given for the lines that were sent last. All else stays as it is now. */
export const withSentPrices = (lines: readonly SaleLineDraft[], sent: readonly SaleLineDraft[]): SaleLineDraft[] =>
  lines.map((line) => {
    const price = line.unitPrice.trim() ? undefined : sent.find(({ key }) => key === line.key)?.defaultPrice;
    return price === undefined ? line : { ...line, defaultPrice: price };
  });

/** Why an order can no longer be changed, or null while it can. */
export const orderIsOver = ({ soNumber, status }: { soNumber: string; status: string }): string | null =>
  status === 'DRAFT' ? null : `${soNumber} is ${documentStatus('sales-order', status).label.toLowerCase()} by now. Only a draft can be changed.`;

const QUOTE_OPEN: ReadonlySet<string> = new Set(['DRAFT', 'USER_REQUESTED']);
/** The same of a quote: a draft, or one that the customer wants at another price. */
export const quoteIsOver = ({ quoteNumber, status }: { quoteNumber: string; status: string }): string | null =>
  QUOTE_OPEN.has(status) ? null : `${quoteNumber} is ${documentStatus('sales-quotation', status).label.toLowerCase()} by now, so it can no longer be changed.`;

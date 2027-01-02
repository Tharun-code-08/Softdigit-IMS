import { parsePoRemarks, taxPercentForPoLine } from '../pdf/po-remarks';

type PricedLine = { productId: string; lineDescription?: string | null; rate: number; entryRate?: number | null; entryFactor?: number | null };
/** An order as the purchase orders service gives it: the GST of its lines stands in the remarks. */
export type PricedOrder = { remarks?: string | null; items: readonly PricedLine[] };

/** The GST in the price of a line, in percent. None when the prices of the order are without GST. */
function gstInPrice({ remarks, items }: PricedOrder, index: number): number {
  const { document } = parsePoRemarks(remarks);
  return document.pricesIncludeTax === true ? taxPercentForPoLine(document.lineItemTaxes, items[index], index) : 0;
}

/**
 * What a stock unit of a line costs when it is received. GST in the price (MRP pricing) is input tax and no part of what the
 * stock costs, so it is taken off, to the paisa, as the receipt forms of the website (po-receipt-units.ts) and the phone do.
 *
 * A line ordered in boxes goes by the price of a box, because `rate` is rounded: 12 pieces at 8.33 are not the box at 100. One
 * ordered in less than the stock unit (grams of what is kept in kilos) goes by `rate`: a paisa is much on the price of a gram.
 */
export function receiptRate(order: PricedOrder, index: number): number {
  const { rate, entryRate, entryFactor } = order.items[index];
  const gst = gstInPrice(order, index);
  const withoutGst = (price: number) => (gst ? Math.round((price / (1 + gst / 100)) * 100) / 100 : price);
  const [boxPrice, inBox] = [Number(entryRate ?? 0), Number(entryFactor ?? 0)];
  return boxPrice > 0 && inBox > 1 ? Math.round((withoutGst(boxPrice) / inBox) * 10_000) / 10_000 : withoutGst(Number(rate));
}

/** Whether GST is taken off any price of this order on its receipts. */
export const receivedWithoutGst = (order: PricedOrder): boolean => order.items.some((_, index) => gstInPrice(order, index) > 0);

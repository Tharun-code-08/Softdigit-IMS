import type { PurchaseOrder } from '@/hooks/use-purchase-orders';
import { parsePoRemarks } from '@/lib/po-document';

/**
 * MRP pricing: a PO rate that includes GST is received at its cost without the GST (the GST is input
 * tax, not part of stock value). A rate on an exclusive PO is used as it is.
 */
function receiptRate(po: { remarks?: string | null } | undefined, productId: string, rate: number): number {
  const { document } = parsePoRemarks(po?.remarks);
  if (!document.pricesIncludeTax) return rate;
  const taxPercent = Number(document.lineItemTaxes?.find((t) => t.productId === productId)?.taxPercent ?? 0);
  return taxPercent > 0 ? Math.round((rate / (1 + taxPercent / 100)) * 100) / 100 : rate;
}

/**
 * B3.1b-2: a quantity still to receive, in the unit the PO line was ordered in (36 PCS left of boxes of 12 is
 * 3 BOX at the box rate) when it comes to whole units of it; else in the stock unit at the stock rate. An empty
 * unit is the product's stock unit (the receipt form fills it in).
 */
export function inOrderedUnit(po: (Pick<PurchaseOrder, 'items'> & Partial<Pick<PurchaseOrder, 'remarks'>>) | undefined, productId: string, stockQty: number) {
  const line = (po?.items ?? []).find((item) => item.productId === productId);
  const factor = Number(line?.entryFactor ?? 0);
  if (line?.entryUom && factor > 0) {
    const units = Math.round((stockQty / factor) * 1000) / 1000;
    if (Number.isInteger(units)) return { quantity: units, uom: line.entryUom, purchaseRate: receiptRate(po, productId, Number(line.entryRate) || 0) };
  }
  return { quantity: stockQty, uom: '', purchaseRate: receiptRate(po, productId, Number(line?.rate) || 0) };
}

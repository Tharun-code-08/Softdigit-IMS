import type { PurchaseOrder } from '@/hooks/use-purchase-orders';

/**
 * B3.1b-2: a quantity still to receive, in the unit the PO line was ordered in (36 PCS left of boxes of 12 is
 * 3 BOX at the box rate) when it comes to whole units of it; else in the stock unit at the stock rate. An empty
 * unit is the product's stock unit (the receipt form fills it in).
 */
export function inOrderedUnit(po: Pick<PurchaseOrder, 'items'> | undefined, productId: string, stockQty: number) {
  const line = (po?.items ?? []).find((item) => item.productId === productId);
  const factor = Number(line?.entryFactor ?? 0);
  if (line?.entryUom && factor > 0) {
    const units = Math.round((stockQty / factor) * 1000) / 1000;
    if (Number.isInteger(units)) return { quantity: units, uom: line.entryUom, purchaseRate: Number(line.entryRate) || 0 };
  }
  return { quantity: stockQty, uom: '', purchaseRate: Number(line?.rate) || 0 };
}

import type { DayRange } from '@/lib/day-range';
import { fieldsOf, figure, words } from '@/lib/report-page';
import { savedRoute } from '@/lib/save-once';
import { lastDays } from '@/lib/stock-reports';

/** What came into the shops and went out of them. Pure, tested in stock-movements.test.ts. */
export type StockMovement = {
  id: string;
  transactionDate: string;
  transactionType: string;
  productCode: string;
  description: string;
  inQty: number;
  outQty: number;
  balanceQty: number;
  referenceNumber: string | null;
  /** Not from an older server, which answers about one shop without saying so. */
  shopName?: string;
  /** The document behind it, such as GOODS_RECEIPT and its id. Null for older movements, and from an older server. */
  sourceType: string | null;
  sourceId: string | null;
};

export function toStockMovement(raw: unknown): StockMovement {
  const row = fieldsOf(raw);
  return {
    id: words(row.id),
    transactionDate: words(row.transaction_date),
    transactionType: words(row.transaction_type),
    productCode: words(row.product_code),
    description: words(row.description),
    inQty: figure(row.in_qty),
    outQty: figure(row.out_qty),
    balanceQty: figure(row.balance_qty),
    referenceNumber: words(row.reference_number) || null,
    shopName: typeof row.shop_name === 'string' ? row.shop_name : undefined,
    sourceType: words(row.source_type) || null,
    sourceId: words(row.source_id) || null,
  };
}

/** The list of each kind of document in the menus (lib/apps/manifest), and the record it is. What is not here has no page on the phone. */
const DOCUMENTS: Record<string, { list: string; kind: string; /** Behind the address of the record. */ part?: string }> = {
  GOODS_RECEIPT: { list: 'goods-receipts', kind: 'goods-receipt' },
  GOODS_ISSUE: { list: 'goods-issues', kind: 'goods-issue' },
  STOCK_TRANSFER: { list: 'stock-transfers', kind: 'stock-transfer' },
  // It was counted before it was posted.
  STOCKTAKE: { list: 'stock-count', kind: 'stock-count', part: '/review' },
  CUSTOMER_RETURN: { list: 'returns', kind: 'customer-return' },
  SUPPLIER_RETURN: { list: 'supplier-returns', kind: 'supplier-return' },
  DELIVERY_NOTE: { list: 'delivery-notes', kind: 'delivery-note' },
  SALES_ORDER: { list: 'sales-orders', kind: 'sales-order' },
  // A sale of the till names the order that it was made into.
  POS_SALE: { list: 'sales-orders', kind: 'sales-order' },
  DAMAGED_STOCK: { list: 'damaged-stock', kind: 'damage-report' },
};

/** The page of the document behind a movement, or null where there is none for this person. `sees`: whether a list stands in their menus. */
export function movementRoute({ sourceType, sourceId }: Pick<StockMovement, 'sourceType' | 'sourceId'>, sees: (linkId: string) => boolean): string | null {
  const document = sourceType !== null && Object.prototype.hasOwnProperty.call(DOCUMENTS, sourceType) ? DOCUMENTS[sourceType] : undefined;
  if (!document || sourceId === null || !sees(document.list)) return null;
  const page = savedRoute(document.kind, sourceId);
  return page && `${page}${document.part ?? ''}`;
}

/** The days that are asked for, both always: without them the server takes 30 days and does not say so. To begin with, and behind an open end, they are the last 90. */
export function movementDays({ from, to }: DayRange, today: string): { from: string; to: string } {
  const last = to ?? (from && from > today ? from : today);
  return { from: from ?? lastDays(last).from, to: last };
}

/** "In 5" or "Out 3": a screen reader leaves out a minus, and takes "5 in" for inches. */
export const movedText = ({ inQty, outQty }: Pick<StockMovement, 'inQty' | 'outQty'>): string => (inQty > 0 ? `In ${inQty}` : `Out ${outQty}`);

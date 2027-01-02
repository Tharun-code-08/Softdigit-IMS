/**
 * The records that have a page of their own, by the name the server has for their kind (`kind` in lib/save-once, which also knows their
 * pages). One table for what every such page offers beside its own actions: `record={{ kind, id }}` of `RecordPage` says which line counts.
 */
type Facts = {
  /** Ask AI can open one by itself, so a question can be about it. Held to `RECORD_PAGES` of the server in record-kind.test.ts. */
  isAsked: boolean;
  /** Where its comments and files stand on the server, in front of `/:id/comments`, and since when (`serverCan`). Null: it has none. */
  comments: { path: string; needs?: string } | null;
};

const at = (path: string, needs?: string) => ({ path, ...(needs ? { needs } : {}) });

export const RECORD_KINDS = {
  'credit-note': { isAsked: false, comments: null },
  customer: { isAsked: true, comments: null },
  'customer-return': { isAsked: false, comments: null },
  'damage-report': { isAsked: false, comments: at('/damaged-stock', 'damage-files') },
  'delivery-note': { isAsked: true, comments: at('/delivery-notes') },
  'eway-bill': { isAsked: false, comments: null },
  'goods-issue': { isAsked: true, comments: at('/goods-issues') },
  'goods-receipt': { isAsked: true, comments: at('/goods-receipts') },
  invoice: { isAsked: true, comments: null },
  'material-request': { isAsked: false, comments: at('/material-requests') },
  payment: { isAsked: false, comments: null },
  product: { isAsked: true, comments: at('/products') },
  'purchase-order': { isAsked: true, comments: at('/purchase-orders') },
  'sales-order': { isAsked: true, comments: at('/sales-orders') },
  'sales-quotation': { isAsked: true, comments: at('/sales-quotations') },
  'stock-count': { isAsked: true, comments: at('/stocktakes') },
  'stock-transfer': { isAsked: true, comments: at('/stock-transfers') },
  supplier: { isAsked: true, comments: null },
  'supplier-bill': { isAsked: true, comments: at('/supplier-bills', 'supplier-bill-files') },
  'supplier-payment': { isAsked: false, comments: null },
  'supplier-return': { isAsked: false, comments: at('/returns/supplier') },
} as const satisfies Record<string, Facts>;

export type RecordKind = keyof typeof RECORD_KINDS;
/** Which record a page shows. */
export type RecordRef = { kind: RecordKind; id: string };

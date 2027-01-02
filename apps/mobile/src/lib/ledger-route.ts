/**
 * The page of the document behind a line of the books, by the kind that the books have for it. The website's lib/apps/document-links has the same list for its own pages.
 * Whatever is not in here opens nothing, such as payroll and the opening balances. Pure, tested in ledger-route.test.ts.
 */
import type { ActionContext } from '@/lib/kit/actions';
import { ID } from '@/lib/kit/address';

type Line = { sourceType: string; sourceId: string; shopId: string | null };
type Page = { isOpen: (now: Pick<ActionContext, 'sees' | 'can'>) => boolean; to: (line: Line) => string; /** The server opens it only for whoever may act in its shop. */ isOfShop?: true };

const PAGES: Record<string, Page> = {
  PAYMENT_RECEIPT: { isOfShop: true, isOpen: ({ sees }) => sees('payments'), to: ({ sourceId }) => `/payments/${sourceId}` },
  SUPPLIER_PAYMENT: { isOfShop: true, isOpen: ({ sees }) => sees('supplier-payments'), to: ({ sourceId }) => `/supplier-payments/${sourceId}` },
  PAYMENT_ENTRY: { isOpen: ({ can }) => can('accounting:read'), to: ({ sourceId }) => `/payment-entries/${sourceId}` },
  JOURNAL_ENTRY: { isOpen: ({ can }) => can('accounting:read'), to: ({ sourceId }) => `/journal-entries/${sourceId}` },
  // The page shows the days of one shop.
  STORE_CLOSING: { isOfShop: true, isOpen: ({ sees }) => sees('store-closing'), to: ({ sourceId, shopId }) => `/store-closing?${shopId ? `shopId=${shopId}&` : ''}day=${sourceId}` },
};

/** `boundTo`: the only shops of somebody who is bound to shops, or null for whoever belongs to the whole company. The books are those of every shop. */
export function ledgerRoute(line: Line, now: Pick<ActionContext, 'sees' | 'can'>, boundTo: readonly string[] | null = null): string | null {
  const page = Object.prototype.hasOwnProperty.call(PAGES, line.sourceType) ? PAGES[line.sourceType] : undefined;
  if (!page || !ID.test(line.sourceId) || !page.isOpen(now)) return null;
  return page.isOfShop && boundTo !== null && line.shopId !== null && !boundTo.includes(line.shopId) ? null : page.to(line);
}

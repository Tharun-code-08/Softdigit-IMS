/**
 * Where a document opens, by its ledger source type (gl_vouchers.source_type) or
 * approval type. One place for the general ledger, party ledger, aging, approvals,
 * notifications and search to build links (apps plan S10–S12). Billing documents open
 * their own pages (S11a invoices and credit notes, S11b supplier bills and payments).
 */
const ROUTES: Record<string, (id: string) => string> = {
  INVOICE: (id) => `/invoices/${id}`,
  DEBIT_NOTE: (id) => `/invoices/${id}`,
  CREDIT_NOTE: (id) => `/credit-notes/${id}`,
  PAYMENT_RECEIPT: (id) => `/payments/${id}`,
  SUPPLIER_BILL: (id) => `/supplier-bills/${id}`,
  /** Aging lists bills as kind BILL (S12). */
  BILL: (id) => `/supplier-bills/${id}`,
  /** A dunning approval's reference is the invoice (S12). */
  INVOICE_DUNNING: (id) => `/invoices/${id}`,
  SUPPLIER_PAYMENT: (id) => `/supplier-payments/${id}`,
  JOURNAL_ENTRY: (id) => `/accounting/journals/${id}`,
  PAYMENT_ENTRY: (id) => `/accounting/payment-entries/${id}`,
  SALES_ORDER: (id) => `/sales/${id}`,
  GOODS_RECEIPT: (id) => `/goods-receipts?record=${encodeURIComponent(id)}`,
  GOODS_ISSUE: (id) => `/goods-issues?record=${encodeURIComponent(id)}`,
  PURCHASE_ORDER: (id) => `/purchase-orders?record=${encodeURIComponent(id)}`,
  /** A stock count's approval. */
  INVENTORY_ADJUSTMENT: (id) => `/stocktakes/${encodeURIComponent(id)}`,
  /** B3.3: a material request's approval. */
  MATERIAL_REQUEST: (id) => `/material-requests?record=${encodeURIComponent(id)}`,
  /** CRM step 4: a move of a deal waiting for approval. */
  CRM_DEAL: (id) => `/crm/deals/${encodeURIComponent(id)}`,
  /** An automation asks for a yes: the reference is its lead. */
  CRM_AUTOMATION: (id) => `/crm/leads/${encodeURIComponent(id)}`,
};

/** The page that shows a document, or null for a type with no page (system vouchers, opening entries…). */
export function documentPath(sourceType: string | null | undefined, id: string | null | undefined): string | null {
  if (!sourceType || !id) return null;
  const route = ROUTES[sourceType.toUpperCase()];
  return route ? route(id) : null;
}

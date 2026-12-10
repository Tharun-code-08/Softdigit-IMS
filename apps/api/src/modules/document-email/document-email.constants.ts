export const DOCUMENT_EMAIL_QUEUE = 'document-email';

export const PDF_IMMEDIATE_RETRIES = 3;
export const PDF_RETRY_DELAY_MS = 500;
export const BACKGROUND_RETRY_BASE_MS = 5 * 60 * 1000;
export const MAX_BACKGROUND_RETRIES = 5;

/** A worker that took an email and has not finished in this long is taken to have died; another may take it. */
export const CLAIM_TTL_MS = 10 * 60 * 1000;
/** The same manual send of the same document to the same address within this long is the same send. */
export const DUPLICATE_WINDOW_MS = 60 * 1000;

/** The sweeper looks for stranded emails this often... */
export const SWEEP_EVERY_CRON = '*/5 * * * *';
/** ...takes up one that has not moved for this long (its live job or retry was lost)... */
export const SWEEP_IDLE_MS = 15 * 60 * 1000;
/** ...and gives up on one that could not be sent for this long. */
export const STUCK_AFTER_MS = 24 * 60 * 60 * 1000;
export const SWEEP_BATCH = 200;

export function backgroundRetryDelayMs(retryCount: number): number {
  return BACKGROUND_RETRY_BASE_MS * Math.max(1, retryCount);
}

/** Maps unified document kind to outbox/audit entity type string. */
export const DOCUMENT_KIND_TO_ENTITY: Record<string, string> = {
  'purchase-order': 'purchase-order',
  invoice: 'invoice',
  'sales-order': 'sales-order',
  'goods-receipt': 'goods-receipt',
  'goods-issue': 'goods-issue',
  'goods-return': 'goods-return',
  'supplier-bill': 'supplier-bill',
  'supplier-payment': 'supplier-payment',
  payment: 'payment',
  'sales-quotation': 'sales-quotation',
};

/** Maps to audit_log entityType (uppercase convention). */
export const DOCUMENT_KIND_TO_AUDIT_ENTITY: Record<string, string> = {
  'purchase-order': 'PURCHASE_ORDER',
  invoice: 'INVOICE',
  'sales-order': 'SALES_ORDER',
  'goods-receipt': 'GOODS_RECEIPT',
  'goods-issue': 'GOODS_ISSUE',
  'goods-return': 'GOODS_RETURN',
  'supplier-bill': 'SUPPLIER_BILL',
  'supplier-payment': 'SUPPLIER_PAYMENT',
  payment: 'PAYMENT',
  'sales-quotation': 'SALES_QUOTATION',
  'credit-note': 'CREDIT_NOTE',
  'customer-statement': 'CUSTOMER',
  'supplier-statement': 'SUPPLIER',
};

export function statusToClient(status: string): string {
  return status.toLowerCase().replace(/_/g, '_');
}

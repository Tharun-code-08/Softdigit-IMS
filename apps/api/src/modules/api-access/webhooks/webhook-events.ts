/**
 * B6.2b: the events a company may subscribe a webhook to, from the event platform's registry (event-ownership.ts).
 * Left out on purpose: sign-in codes (auth.otp-requested), and internal hand-offs between workers (workflow actions,
 * e-invoice requests, dunning steps, customer replies), which are not business facts for another system.
 */
export const WEBHOOK_EVENTS: readonly { type: string; label: string }[] = [
  { type: 'purchase-order.created', label: 'A purchase order was created' },
  { type: 'goods-receipt.created', label: 'Goods were received into stock' },
  { type: 'stock.fell-below-minimum', label: 'A product fell below its minimum stock' },
  { type: 'quotation.received', label: 'A supplier submitted a quotation' },
  { type: 'approval.requested', label: 'An approval was requested' },
  { type: 'approval.approved', label: 'An approval was granted' },
  { type: 'approval.rejected', label: 'An approval was rejected' },
  { type: 'inventory-lot.expiring', label: 'A batch is nearing expiry' },
  { type: 'inventory-lot.expiring-critical', label: 'A batch expires very soon' },
  { type: 'inventory-lot.expired', label: 'A batch expired' },
  { type: 'invoice.created', label: 'An invoice was issued (including POS sales)' },
  { type: 'invoice.paid', label: 'An invoice was fully paid' },
  { type: 'crm.lead-created', label: 'A lead was added' },
  { type: 'crm.lead-status-changed', label: 'A lead got another status' },
  { type: 'crm.deal-created', label: 'A deal was added' },
  { type: 'crm.deal-stage-changed', label: 'A deal moved to another stage (also won and lost)' },
];

export const WEBHOOK_EVENT_TYPES: ReadonlySet<string> = new Set(WEBHOOK_EVENTS.map((e) => e.type));

/** The event a test send carries (never from the outbox). */
export const WEBHOOK_PING = 'webhook.ping';

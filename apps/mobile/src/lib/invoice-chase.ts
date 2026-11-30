/**
 * Chasing payment on the phone (mobile roadmap 2.3, O3, approved choice 3): the server's emails
 * (the invoice with its PDF; a payment request) and the phone's share sheet (the invoice PDF, for
 * WhatsApp). Pure rules, tested in invoice-chase.test.ts.
 */
export type ChaseAccess = { email: boolean; request: boolean };

/**
 * Emailing an invoice needs the invoices module and shop:write or billing:write; a payment request
 * needs the accounting module and accounting:post (both as the server asks; it checks again).
 */
export function chaseAccess(modules: Record<string, { usable: boolean } | undefined> | undefined, can: (p: string) => boolean): ChaseAccess {
  const usable = (key: string) => modules?.[key]?.usable !== false;
  return {
    email: usable('invoices') && (can('shop:write') || can('billing:write')),
    request: usable('accounting') && can('accounting:post'),
  };
}

/** A payment request can be sent for an issued or part-paid invoice with something open. */
export function canAskForPayment(status: string, balance: number): boolean {
  return balance > 0.004 && (status === 'ISSUED' || status === 'PARTIALLY_PAID');
}

/** An invoice can be emailed once issued (not a draft, not void). */
export function canEmailInvoice(status: string): boolean {
  return status !== 'DRAFT' && status !== 'VOID';
}

export type RequestForm = { amount: string; recipient: string; message: string };

/** A problem with a payment request, in plain words, or null. An empty email uses the customer's. */
export function requestProblem(form: RequestForm, balance: number): string | null {
  const text = form.amount.replace(/,/g, '').trim();
  if (text) {
    if (!/^\d+(\.\d{1,2})?$/.test(text) || Number(text) <= 0) return 'Enter the amount, like 1500 or 1500.50.';
    if (Number(text) > balance + 0.004) return `That is more than is open on this invoice (${balance.toFixed(2)}).`;
  }
  const email = form.recipient.trim();
  if (email && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(email)) return 'Enter a valid email, or leave it empty to use the customer’s.';
  if (form.message.length > 1000) return 'Keep the message under 1000 characters.';
  return null;
}

export function requestBody(invoiceId: string, form: RequestForm): Record<string, unknown> {
  const amount = form.amount.replace(/,/g, '').trim();
  return {
    invoiceId,
    amount: amount ? Number(amount) : undefined,
    recipient: form.recipient.trim() || undefined,
    message: form.message.trim() || undefined,
  };
}

export function invoicePdfUrl(invoiceId: string): string | null {
  return /^[A-Za-z0-9-]{1,64}$/.test(invoiceId) ? `/documents/invoice/${invoiceId}/pdf` : null;
}

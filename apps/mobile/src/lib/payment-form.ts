/**
 * Recording money on the phone (mobile roadmap 2.3): a customer's payment against one invoice
 * (`POST /payments`) or a payment of one supplier bill (`POST /supplier-payments`), as the server
 * records them (approved choice 1). The server checks the amount against what is really open and
 * works out every total; the phone checks only what it can see. Pure rules, tested in
 * payment-form.test.ts.
 */
export type PaymentSide = 'customer' | 'supplier';

export type PaymentForm = {
  amount: string;
  date: string;
  method: string;
  reference: string;
  remarks: string;
  /** One key per payment being recorded, kept across retries and restarts (saved with the draft). */
  idempotencyKey: string;
};

export const QUICK_METHODS = ['Cash', 'UPI', 'Bank transfer', 'Cheque'];

export function emptyForm(today: string, idempotencyKey: string, balance?: number): PaymentForm {
  return { amount: balance && balance > 0 ? balance.toFixed(2) : '', date: today, method: '', reference: '', remarks: '', idempotencyKey };
}

/** Nothing typed beyond what the form starts with: no draft is kept. */
export function isUntouched(form: PaymentForm, start: Pick<PaymentForm, 'amount' | 'date'>): boolean {
  return form.amount === start.amount && form.date === start.date && !form.method && !form.reference.trim() && !form.remarks.trim();
}

/** The amount as a number, or null when it isn't a plain money amount (up to two decimals). */
export function parseAmount(raw: string): number | null {
  const text = raw.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * A problem with the form in plain words, or null. `balance` is what the server says is open on the
 * bill; the server checks again when it records the payment.
 */
export function paymentProblem(form: PaymentForm, balance: number, today: string): string | null {
  const amount = parseAmount(form.amount);
  if (amount === null) return 'Enter the amount, like 1500 or 1500.50.';
  if (amount <= 0) return 'The amount must be more than zero.';
  if (amount > balance + 0.004) return `That is more than is open on this bill (${balance.toFixed(2)}).`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) return 'Enter the date as YYYY-MM-DD.';
  if (form.date > today) return 'The date can’t be in the future.';
  if (form.reference.length > 100) return 'Keep the reference under 100 characters.';
  if (form.remarks.length > 500) return 'Keep the note under 500 characters.';
  return null;
}

/** What the server takes for each kind of payment. */
export function paymentBody(side: PaymentSide, documentId: string, form: PaymentForm): Record<string, unknown> {
  const common = {
    amount: parseAmount(form.amount),
    method: form.method.trim() || undefined,
    reference: form.reference.trim() || undefined,
    remarks: form.remarks.trim() || undefined,
    idempotencyKey: form.idempotencyKey,
  };
  return side === 'customer'
    ? { invoiceId: documentId, receiptDate: form.date, ...common }
    : { supplierBillId: documentId, paymentDate: form.date, ...common };
}

export const paymentPath = (side: PaymentSide) => (side === 'customer' ? '/payments' : '/supplier-payments');

/** The recorded payment's PDF: the customer's receipt, or the supplier payment voucher. */
export function paymentPdfUrl(side: PaymentSide, paymentId: string): string | null {
  if (!/^[A-Za-z0-9-]{1,64}$/.test(paymentId)) return null;
  return `/documents/${side === 'customer' ? 'payment' : 'supplier-payment'}/${paymentId}/pdf`;
}

/** The number the server gave the payment (receipts and supplier payments name it differently). */
export function paymentNumber(saved: Record<string, unknown> | null | undefined): string {
  const value = saved?.receiptNumber ?? saved?.paymentNumber ?? saved?.number;
  return typeof value === 'string' && value ? value : 'Payment';
}

/**
 * Who may record payments: the module is usable and the person holds one of the permissions the
 * server asks for (`shop:write` or `billing:write`). The server checks again.
 */
export function canRecord(side: PaymentSide, modules: Record<string, { usable: boolean } | undefined> | undefined, can: (p: string) => boolean): boolean {
  const mod = modules?.[side === 'customer' ? 'payments' : 'supplier-payments'];
  if (mod && !mod.usable) return false;
  return can('shop:write') || can('billing:write');
}

/** The open bills a payment can be recorded against: issued or part paid, with something open. */
export function isPayable(status: string | null | undefined, open: number): boolean {
  return open > 0.004 && (status === 'ISSUED' || status === 'PARTIALLY_PAID' || status === undefined || status === null);
}

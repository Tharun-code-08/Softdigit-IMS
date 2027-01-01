/**
 * Recording money on the phone (mobile roadmap 2.3): a customer's payment against one invoice
 * (`POST /payments`) or a payment of one supplier bill (`POST /supplier-payments`), as the server
 * records them (approved choice 1). The server checks the amount against what is really open and
 * works out every total; the phone checks only what it can see. Pure rules, tested in
 * payment-form.test.ts.
 */
import type { FieldErrors } from '@/lib/errors';

export type PaymentSide = 'customer' | 'supplier';

export type PaymentForm = {
  amount: string;
  date: string;
  method: string;
  reference: string;
  remarks: string;
};

export const QUICK_METHODS = ['Cash', 'UPI', 'Bank transfer', 'Cheque'];

export function emptyForm(today: string, balance?: number): PaymentForm {
  return { amount: balance && balance > 0 ? balance.toFixed(2) : '', date: today, method: '', reference: '', remarks: '' };
}

/**
 * The method a payment is saved with: the one chosen, else cash. Where the books have modes of
 * payment, "cash" is the cash mode's own name; with no cash mode among them the form asks.
 */
export function effectiveMethod(chosen: string, modes: readonly { name: string; type: string }[]): string {
  if (chosen.trim()) return chosen;
  if (!modes.length) return 'Cash';
  return modes.find((m) => m.type === 'CASH')?.name ?? modes.find((m) => m.name.trim().toLowerCase() === 'cash')?.name ?? '';
}

/** Where the money of a mode of payment goes, or null when the books do not say. */
export function accountText(method: string, modes: readonly { name: string; account?: { code: string; name: string } }[]): string | null {
  const account = modes.find((m) => m.name === method)?.account;
  return account ? `Account: ${account.code} ${account.name}` : null;
}

/** The amount as a number, or null when it isn't a plain money amount (up to two decimals). */
export function parseAmount(raw: string): number | null {
  const text = raw.replace(/,/g, '').trim();
  if (!/^\d+(\.\d{1,2})?$/.test(text)) return null;
  const value = Number(text);
  return Number.isFinite(value) ? value : null;
}

/**
 * What is wrong with the form, by field, in plain words. `balance` is what the server says is open on
 * the bill; the server checks again when it records the payment.
 */
export function paymentProblems(form: PaymentForm, balance: number, today: string): FieldErrors {
  const problems: FieldErrors = {};
  const amount = parseAmount(form.amount);
  if (amount === null) problems.amount = 'Enter the amount, like 1500 or 1500.50.';
  else if (amount <= 0) problems.amount = 'The amount must be more than zero.';
  else if (amount > balance + 0.004) problems.amount = `That is more than is open on this bill (${balance.toFixed(2)}).`;
  if (!/^\d{4}-\d{2}-\d{2}$/.test(form.date)) problems.date = 'Choose a date.';
  else if (form.date > today) problems.date = 'The date can’t be in the future.';
  if (!form.method.trim()) problems.method = 'Choose how it was paid.';
  if (form.reference.length > 100) problems.reference = 'Keep the reference under 100 characters.';
  if (form.remarks.length > 500) problems.remarks = 'Keep the note under 500 characters.';
  return problems;
}

/** What the server calls something else, for the marks of the form. */
export const PAYMENT_NAMES = { receiptDate: 'date', paymentDate: 'date' };

/** What the server takes for each kind of payment; the save's key is added when it is sent. */
export function paymentBody(side: PaymentSide, documentId: string, form: PaymentForm): Record<string, unknown> {
  const common = {
    amount: parseAmount(form.amount),
    method: form.method.trim() || undefined,
    reference: form.reference.trim() || undefined,
    remarks: form.remarks.trim() || undefined,
  };
  return side === 'customer'
    ? { invoiceId: documentId, receiptDate: form.date, ...common }
    : { supplierBillId: documentId, paymentDate: form.date, ...common };
}

/** The form as it was sent: shown, held, while the end of a save is not known. */
export function formFromBody(body: Record<string, unknown>): PaymentForm {
  const text = (value: unknown) => (typeof value === 'string' ? value : '');
  return {
    amount: typeof body.amount === 'number' ? body.amount.toFixed(2) : '',
    date: text(body.receiptDate) || text(body.paymentDate),
    method: text(body.method),
    reference: text(body.reference),
    remarks: text(body.remarks),
  };
}

export const paymentPath = (side: PaymentSide) => (side === 'customer' ? '/payments' : '/supplier-payments');

/** What is said once it is saved. Sending it again after a lost answer gives back the payment of the first time. Null: it was found by asking. */
export function recordedText(saved: { number: string; reversedAt: string | null } | null): string {
  if (!saved) return 'The payment you sent before was saved';
  return saved.reversedAt ? `${saved.number} was recorded before, and has been reversed since` : `${saved.number} recorded`;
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

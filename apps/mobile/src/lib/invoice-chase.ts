import type { FieldErrors } from '@/lib/errors';

/** A bill that is still to be paid: when it is late, and asking the customer for the money by email. Pure rules, tested in invoice-chase.test.ts. */
const CENT = 0.004;

/** Overdue from the day after its due date, while something of it is open. `today`: the day of the company. */
export const isOverdue = ({ status, dueDate, balance }: { status: string; dueDate?: string | null; balance: number }, today: string): boolean =>
  status !== 'VOID' && status !== 'DRAFT' && balance > CENT && Boolean(dueDate) && String(dueDate).slice(0, 10) < today;

/** A payment request can be sent for an issued or part-paid invoice with something open. */
export function canAskForPayment(status: string, balance: number): boolean {
  return balance > CENT && (status === 'ISSUED' || status === 'PARTIALLY_PAID');
}

/** An invoice can be emailed once issued (not a draft, not void). */
export function canEmailInvoice(status: string): boolean {
  return status !== 'DRAFT' && status !== 'VOID';
}

export type RequestForm = { amount: string; recipient: string; message: string };
export const emptyRequest = (): RequestForm => ({ amount: '', recipient: '', message: '' });
export type RequestBody = { invoiceId: string; amount?: number; recipient?: string; message?: string };

/** The longest message that the server takes. */
export const MESSAGE_MOST = 1000;
const amountIn = ({ amount }: RequestForm) => amount.replace(/,/g, '').trim();

/** What is wrong with a payment request, by field. An empty amount is all that is open, and an empty email the customer's own. */
export function requestProblems(form: RequestForm, { balance, email }: { balance: number; email?: string | null }): FieldErrors {
  const amount = amountIn(form);
  const recipient = form.recipient.trim();
  const isAmount = /^\d+(\.\d{1,2})?$/.test(amount) && Number(amount) > 0;
  return {
    ...(amount && !isAmount ? { amount: 'Enter the amount, like 1500 or 1500.50' } : {}),
    ...(isAmount && Number(amount) > balance + CENT ? { amount: `That is more than is open on this invoice (${balance.toFixed(2)})` } : {}),
    ...(recipient && !/^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(recipient) ? { recipient: 'Enter a valid email' } : {}),
    ...(!recipient && !email?.trim() ? { recipient: 'Enter the customer’s email' } : {}),
    ...(form.message.length > MESSAGE_MOST ? { message: `Keep the message under ${MESSAGE_MOST} characters` } : {}),
  };
}

export function requestBody(invoiceId: string, form: RequestForm): RequestBody {
  const amount = amountIn(form);
  return {
    invoiceId,
    amount: amount ? Number(amount) : undefined,
    recipient: form.recipient.trim() || undefined,
    message: form.message.trim() || undefined,
  };
}

/** The form of a request that was sent, for one that an older version of the app kept without it. */
export const requestForm = ({ amount, recipient = '', message = '' }: RequestBody): RequestForm => ({ amount: amount === undefined ? '' : String(amount), recipient, message });

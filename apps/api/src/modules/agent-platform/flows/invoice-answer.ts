import { amount } from './add-product-answer';
import { parseReceiptDate } from './receive-lines';

/** What the form offered: ids only. The database is asked again for everything that matters. */
export type InvoiceOffer = { customers: string[] };

export type InvoiceAnswer = { customerId: string; total: number; dueDate: string | null; remarks: string };

/** Starting values to open the form again with after a problem: what was typed is kept exactly as typed. */
export type InvoicePrefill = Partial<{ customerId: string; total: string; dueDate: string; remarks: string }>;

export type InvoiceCheck = { ok: true; value: InvoiceAnswer } | { ok: false; problems: string[]; prefill: InvoicePrefill };

const text = (v: unknown): string => (typeof v === 'string' ? v.trim() : typeof v === 'number' && Number.isFinite(v) ? String(v) : '');

/**
 * Checks what the invoice form sent. The customer must be one the form offered; the total a real amount above zero; the due date,
 * when given, a real date that is not before today (`today` is the business day, YYYY-MM-DD). Everything fine is kept for the form to
 * open again with.
 */
export function checkInvoiceAnswer(raw: Record<string, unknown>, offered: InvoiceOffer | null, today: string): InvoiceCheck {
  const problems: string[] = [];
  const prefill: InvoicePrefill = {};

  const customerId = text(raw.customer);
  if (customerId && (!offered || offered.customers.includes(customerId))) prefill.customerId = customerId;
  else problems.push('Choose a customer from the list.');

  const totalText = text(raw.total);
  const total = amount(totalText);
  if (totalText) prefill.total = totalText.slice(0, 20);
  if (total === null || total <= 0) problems.push('Type the total as an amount above zero, for example 12400.');

  const dueText = text(raw.due_date);
  let dueDate: string | null = null;
  if (dueText) {
    prefill.dueDate = dueText.slice(0, 10);
    dueDate = parseReceiptDate(dueText);
    if (!dueDate) problems.push('The due date is not a date: write it like 31/12/2026, or leave it blank.');
    else if (dueDate < today) problems.push('The due date cannot be before today.');
  }

  const remarks = text(raw.remarks);
  if (remarks.length > 200) problems.push('Remarks are too long (200 letters at most).');
  else if (remarks) prefill.remarks = remarks;

  if (problems.length > 0) return { ok: false, problems, prefill };
  return { ok: true, value: { customerId, total: total!, dueDate, remarks } };
}

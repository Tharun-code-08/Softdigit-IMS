import type { InvoiceAnswer } from '@/contracts/invoice';

/** A bill's receipts as the server sends them: dated by `receiptDate`, a reversed one kept and marked. */
export type InvoicePayment = {
  id: string;
  /** RCPT-0012 */
  number: string | null;
  amount: number;
  date: string | null;
  method: string | null;
  reference: string | null;
  reversed: boolean;
};

export function toInvoicePayments(invoice: unknown): InvoicePayment[] {
  const rows = (invoice as InvoiceAnswer | null | undefined)?.payments;
  if (!Array.isArray(rows)) return [];
  return rows.map((p) => ({
    id: String(p.id ?? ''),
    number: p.receiptNumber ?? null,
    amount: Number(p.amount ?? 0),
    date: p.receiptDate ?? null,
    method: p.method ?? null,
    reference: p.reference ?? null,
    reversed: Boolean(p.reversedAt),
  }));
}

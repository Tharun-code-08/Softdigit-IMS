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
  const rows = (invoice as { payments?: unknown } | null | undefined)?.payments;
  if (!Array.isArray(rows)) return [];
  return (rows as Record<string, unknown>[]).map((p) => ({
    id: String(p.id ?? ''),
    number: (p.receiptNumber as string) ?? null,
    amount: Number(p.amount ?? 0),
    date: (p.receiptDate as string) ?? (p.paymentDate as string) ?? null,
    method: (p.method as string) ?? null,
    reference: (p.reference as string) ?? null,
    reversed: Boolean(p.reversedAt),
  }));
}

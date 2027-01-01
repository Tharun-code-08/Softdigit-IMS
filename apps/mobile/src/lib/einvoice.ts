/**
 * What a bill's e-invoice (its number from the GST portal) means for someone about to hand the bill over. Pure rules,
 * tested in einvoice.test.ts.
 */
export type EinvoiceSummary = { status: string; errorMessage: string | null };

export function toEinvoice(raw: unknown): EinvoiceSummary | null {
  const e = raw as { status?: unknown; errorMessage?: unknown } | null | undefined;
  if (!e || typeof e.status !== 'string') return null;
  return { status: e.status, errorMessage: typeof e.errorMessage === 'string' && e.errorMessage.trim() ? e.errorMessage.trim() : null };
}

/**
 * A bill's PDF is made anew once the bill is another one, and also once its number from the portal has come or was taken back: that stands in
 * a record of its own, so the bill does not change with it.
 */
export const paperVersion = ({ updatedAt, status, einvoice }: { updatedAt?: string; status: string; einvoice?: EinvoiceSummary | null }): string => [updatedAt ?? status, einvoice?.status].filter(Boolean).join(' ');

export type EinvoiceNotice = { title: string; message: string };

/** Nothing to say for a bill with no e-invoice asked for, or one that has its number. */
export function einvoiceNotice(einvoice: EinvoiceSummary | null | undefined): EinvoiceNotice | null {
  if (einvoice?.status === 'PENDING') {
    return { title: 'E-invoice number not there yet', message: 'The GST portal has not given this bill its number yet. A copy made now does not carry it.' };
  }
  if (einvoice?.status === 'FAILED') {
    return {
      title: 'E-invoice refused',
      message: `This bill has no e-invoice number.${einvoice.errorMessage ? ` The portal said: ${einvoice.errorMessage}` : ''}`,
    };
  }
  return null;
}

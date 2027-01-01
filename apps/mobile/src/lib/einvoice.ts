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

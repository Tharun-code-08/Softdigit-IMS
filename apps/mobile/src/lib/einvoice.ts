/**
 * What a bill's e-invoice (its number from the GST portal) means for someone about to hand the bill over. Pure rules,
 * tested in einvoice.test.ts.
 */
/** `irn`: its long number, with the receipt of the portal for it. Only on the bill itself, not in a list. */
export type EinvoiceSummary = { status: string; errorMessage: string | null; irn?: string; ackNumber?: string; ackDate?: string };

const textIn = (value: unknown): string | undefined => (typeof value === 'string' && value.trim() ? value.trim() : undefined);

export function toEinvoice(raw: unknown): EinvoiceSummary | null {
  const e = raw as Partial<Record<keyof EinvoiceSummary, unknown>> | null | undefined;
  if (!e || typeof e.status !== 'string') return null;
  return { status: e.status, errorMessage: textIn(e.errorMessage) ?? null, irn: textIn(e.irn), ackNumber: textIn(e.ackNumber), ackDate: textIn(e.ackDate) };
}

/**
 * A bill's PDF is made anew once the bill is another one, and also once its number from the portal has come or was taken back: that stands in
 * a record of its own, so the bill does not change with it.
 */
export const paperVersion = ({ updatedAt, status, einvoice }: { updatedAt?: string; status: string; einvoice?: EinvoiceSummary | null }): string => [updatedAt ?? status, einvoice?.status].filter(Boolean).join(' ');

/** The portal has given it one that still counts. */
export const hasPortalNumber = (einvoice: EinvoiceSummary | null | undefined): boolean => einvoice?.status === 'GENERATED';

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

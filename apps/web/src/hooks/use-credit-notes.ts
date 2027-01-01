import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EinvoiceStatus } from '@/hooks/compliance/use-gst-portal';
import { api } from '@/api/client';
import type { InvoiceLinePayload } from '@/lib/invoice-lines';
import { apiData } from '@/lib/api-data';
import { paperParam, type PaperSize } from '@/hooks/use-invoice-paper';

export type CreditNoteStatus = 'DRAFT' | 'ISSUED' | 'APPLIED' | 'VOID';

export type CreditNote = {
  id: string;
  creditNumber: string;
  creditDate: string;
  shopId: string;
  customerId: string;
  invoiceId: string | null;
  returnId: string | null;
  status: CreditNoteStatus;
  amount: string;
  appliedAmt: string;
  /** What of the used credit was handed back in money (a customer return's note); the rest is set against invoices. */
  handedBack?: string;
  reason: string | null;
  remarks: string | null;
  customer?: { id: string; customerName: string; customerCode?: string };
  invoice?: { id: string; invoiceNumber: string } | null;
  return?: { id: string; returnNumber: string } | null;
  /** Its e-invoice, under a GSTIN with e-invoicing on: the IRN once generated. */
  einvoice?: { status: EinvoiceStatus; irn: string | null } | null;
};

export type CreateCreditNotePayload = {
  customerId: string;
  shopId?: string;
  invoiceId?: string;
  creditDate?: string;
  reason: string;
  remarks?: string;
  /** Accounting dimensions (slice 10.1b); left out against an invoice, the invoice's. */
  dimensions?: Record<string, string>;
  items: InvoiceLinePayload[];
};

const keys = {
  all: ['credit-notes'] as const,
  list: (customerId?: string) => [...keys.all, 'list', customerId ?? 'all'] as const,
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

export function useCreditNotes(customerId?: string) {
  return useQuery({
    queryKey: keys.list(customerId),
    queryFn: async () => unwrap<CreditNote[]>(await api.get('/credit-notes', { params: { customer_id: customerId || undefined } })),
  });
}

/** Credit notes settle invoices and move the books: refresh those too. */
function useInvalidate() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: keys.all }), qc.invalidateQueries({ queryKey: ['invoices'] }), qc.invalidateQueries({ queryKey: ['accounting'] })]);
}

export function useCreateCreditNote() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (payload: CreateCreditNotePayload) => unwrap<CreditNote>(await api.post('/credit-notes', payload)),
    onSuccess: invalidate,
  });
}

export function useVoidCreditNote() {
  const invalidate = useInvalidate();
  return useMutation({
    mutationFn: async (args: { id: string; reason: string }) => unwrap<CreditNote>(await api.post(`/credit-notes/${args.id}/void`, { reason: args.reason })),
    onSuccess: invalidate,
  });
}

/** Download a credit note's PDF through the API client (it carries the session). */
export async function downloadCreditNotePdf(id: string, creditNumber: string, paper?: PaperSize) {
  const res = await api.get(`/credit-notes/${id}/pdf`, { responseType: 'blob', ...(paper ? { params: { paper: paperParam(paper) } } : {}) });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = `credit-note-${creditNumber}.pdf`;
  a.click();
  URL.revokeObjectURL(url);
}

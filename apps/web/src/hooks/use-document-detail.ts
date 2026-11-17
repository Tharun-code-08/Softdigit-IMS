import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { CreditNote } from '@/hooks/use-credit-notes';
import type { Invoice } from '@/hooks/use-invoices';

/** One invoice or credit note for its page (apps plan S11a). */

export type InvoiceDetail = Invoice & {
  customer?: { id: string; customerName: string; email?: string | null; gstin?: string | null };
  salesOrder?: { id: string; soNumber: string } | null;
  payments: { id: string; receiptNumber: string; receiptDate: string; amount: string; method: string | null; reference?: string | null }[];
  creditNotes: { id: string; creditNumber: string; creditDate: string; amount: string; appliedAmt: string; status: string }[];
  ewayBills: { id: string; ewayBillNumber: string; status: string; validUpto: string | null }[];
  debitNotes: { id: string; invoiceNumber: string; invoiceDate: string; totalValue: string; status: string }[];
  againstInvoice: { id: string; invoiceNumber: string } | null;
  einvoice?: { status: string; irn: string | null; ackNumber?: string | null; ackDate?: string | null } | null;
};

export type CreditNoteDetail = CreditNote & {
  taxableValue?: string;
  cgstAmount?: string;
  sgstAmount?: string;
  igstAmount?: string;
  cessAmount?: string;
  items?: { id: string; lineNo: number; description: string; quantity: string; unitPrice: string; gstRate?: string; lineValue?: string }[];
};

const body = <T,>(res: { data: unknown }) => ((res.data as { data?: T })?.data ?? res.data) as T;

export function useInvoiceDetail(id: string | undefined) {
  return useQuery({
    queryKey: ['invoices', 'detail', id],
    queryFn: async () => body<InvoiceDetail>(await api.get(`/invoices/${id}`)),
    enabled: Boolean(id),
    retry: false,
  });
}

export function useCreditNoteDetail(id: string | undefined) {
  return useQuery({
    queryKey: ['credit-notes', 'detail', id],
    queryFn: async () => body<CreditNoteDetail>(await api.get(`/credit-notes/${id}`)),
    enabled: Boolean(id),
    retry: false,
  });
}

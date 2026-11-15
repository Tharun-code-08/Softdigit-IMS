import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EinvoiceStatus } from '@/hooks/accounting/use-gst-portal';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';
import type { InvoiceLinePayload } from '@/lib/invoice-lines';

export type Invoice = {
  customFields?: Record<string, unknown> | null;
  id: string;
  invoiceNumber: string;
  invoiceDate: string;
  status: string;
  totalValue: string | number;
  /** The invoice's currency, and for a foreign one its rate to the base currency (accounting 6.1b). */
  currency?: string | null;
  fxRateUsed?: string | number | null;
  paidValue?: string | number;
  /** Settled by credit notes; open = total − paid − credited. */
  creditedValue?: string | number;
  dueDate?: string | null;
  remarks?: string | null;
  customer?: { customerName: string };
  salesOrder?: { soNumber: string };
  taxAmount?: string | number;
  items?: { id: string; lineNo: number; description: string; quantity: string; unitPrice: string; taxableValue: string; lineValue: string }[];
  /** INVOICE, or DEBIT_NOTE: a further charge on the invoice in againstInvoiceId. */
  kind?: 'INVOICE' | 'DEBIT_NOTE';
  againstInvoiceId?: string | null;
  customerId?: string;
  shopId?: string;
  /** Its e-invoice, under a GSTIN with e-invoicing on: the IRN once generated. */
  einvoice?: { status: EinvoiceStatus; irn: string | null } | null;
};

export type CreateInvoicePayload = {
  invoiceNumber?: string;
  invoiceDate?: string;
  salesOrderId?: string;
  customerId: string;
  shopId?: string;
  /** Lines; the server works out GST and the total from them. */
  items?: InvoiceLinePayload[];
  /** Only for an invoice with neither lines nor a sales order (the server checks it otherwise). */
  totalValue?: number;
  /** A foreign currency, and its rate to the base currency (left out: the company rate on the invoice date). */
  currency?: string;
  exchangeRate?: number;
  dueDate?: string;
  /** Payment terms for the schedule; defaults to the customer's, then the company's. */
  paymentTermsTemplateId?: string;
  /** Go over the customer's credit limit (needs accounting:approve). */
  overrideCreditLimit?: boolean;
  /** Place of supply (a GST state code); left out, the server takes the customer's. */
  placeOfSupply?: string;
  /** DEBIT_NOTE: a further charge on againstInvoiceId (lines required). */
  kind?: 'INVOICE' | 'DEBIT_NOTE';
  againstInvoiceId?: string;
  remarks?: string;
};

const keys = {
  all: ['invoices'] as const,
  list: () => [...keys.all, 'list'] as const,
};

export function useInvoices(customFieldFilter?: string) {
  return useQuery({
    queryKey: [...keys.list(), customFieldFilter ?? ''],
    queryFn: async () => {
      // Newest 100; the API caps a page at 100.
      return fetchAllCursorPages<Invoice>('/invoices', { take: 100, cf: customFieldFilter });
    },
  });
}

export function useCreateInvoice() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateInvoicePayload) => {
      const res = await api.post('/invoices', payload);
      return res.data.data as Invoice;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}


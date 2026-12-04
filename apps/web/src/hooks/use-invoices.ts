import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { EinvoiceStatus } from '@/hooks/accounting/use-gst-portal';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';
import type { GstInvoiceType } from '@/lib/gst-invoice-type';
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
  customer?: { customerName: string; customerCode?: string };
  /** A walk-in sale's buyer: their name and, if given, mobile number (billed to the plant's walk-in customer). */
  walkInName?: string | null;
  walkInPhone?: string | null;
  salesOrder?: { soNumber: string };
  taxAmount?: string | number;
  items?: { id: string; lineNo: number; description: string; quantity: string; uom?: string; unitPrice: string; taxableValue: string; lineValue: string; entryUom?: string | null; entryQuantity?: string | null; entryRate?: string | null }[];
  /** INVOICE, or DEBIT_NOTE: a further charge on the invoice in againstInvoiceId. */
  kind?: 'INVOICE' | 'DEBIT_NOTE';
  againstInvoiceId?: string | null;
  customerId?: string;
  shopId?: string;
  /** Its e-invoice, under a GSTIN with e-invoicing on: the IRN once generated. */
  einvoice?: { status: EinvoiceStatus; irn: string | null } | null;
  /** The GST state code it was supplied to (96 for an export). */
  placeOfSupply?: string | null;
  /** Export, SEZ supply or deemed export (slice 9.3), and an export's details. */
  invoiceType?: GstInvoiceType;
  exportCountry?: string | null;
  exportPortCode?: string | null;
  shippingBillNumber?: string | null;
  shippingBillDate?: string | null;
  lut?: { id: string; referenceNumber: string; financialYear: string } | null;
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId } on its income in the books. */
  dimensions?: Record<string, string> | null;
};

export type CreateInvoicePayload = {
  invoiceNumber?: string;
  invoiceDate?: string;
  salesOrderId?: string;
  /** B3.5c: a delivered delivery note to invoice (its lines as delivered). */
  deliveryNoteId?: string;
  /** Left out with walkIn, which bills the plant's walk-in customer. */
  customerId?: string;
  /** A walk-in sale: the buyer's name (required) and mobile number (optional). */
  walkIn?: boolean;
  walkInName?: string;
  walkInPhone?: string;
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
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId }. */
  dimensions?: Record<string, string>;
  /** Export, SEZ supply or deemed export (slice 9.3); an export names its country, and its port and shipping bill when known. */
  invoiceType?: GstInvoiceType;
  exportCountry?: string;
  exportPortCode?: string;
  shippingBillNumber?: string;
  shippingBillDate?: string;
};

/** An export's port, shipping bill and country, added or corrected once customs give them; '' clears one. */
export type ExportDetailsPayload = { exportCountry?: string; exportPortCode?: string; shippingBillNumber?: string; shippingBillDate?: string };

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


export function useUpdateExportDetails(invoiceId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: ExportDetailsPayload) => {
      const res = await api.patch(`/invoices/${invoiceId}/export-details`, payload);
      return res.data.data as Invoice;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

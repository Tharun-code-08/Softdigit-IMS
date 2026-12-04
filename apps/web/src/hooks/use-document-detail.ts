import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { CreditNote } from '@/hooks/use-credit-notes';
import type { Invoice } from '@/hooks/use-invoices';
import type { Payment } from '@/hooks/use-payments';
import type { SupplierBill } from '@/hooks/use-supplier-bills';
import type { SupplierPayment } from '@/hooks/use-supplier-payments';
import { apiData } from '@/lib/api-data';

/** One billing document for its page: invoices and credit notes (apps plan S11a), supplier bills and payments (S11b). */

export type InvoiceDetail = Invoice & {
  customer?: { id: string; customerName: string; email?: string | null; gstin?: string | null };
  salesOrder?: { id: string; soNumber: string } | null;
  /** Left out by the API without customer_payment:read (ASVS V8.2.1). */
  payments?: { id: string; receiptNumber: string; receiptDate: string; amount: string; method: string | null; reference?: string | null }[];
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
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId }. */
  dimensions?: Record<string, string> | null;
};

export type SupplierBillDetail = SupplierBill & {
  debitedValue?: string | number;
  taxableValue?: string | number;
  totalCgst?: string | number;
  totalSgst?: string | number;
  totalIgst?: string | number;
  totalCess?: string | number;
  remarks?: string | null;
  /** Accounting dimensions (slice 10.1b): { dimensionId: valueId }; a line's are over these. */
  dimensions?: Record<string, string> | null;
  supplier?: { id: string; supplierCode?: string; supplierName: string; gstin?: string | null };
  purchaseOrder?: { id: string; poNumber: string } | null;
  goodsReceipt?: { id: string; grNumber: string } | null;
  items?: {
    id: string;
    lineNo: number;
    description?: string | null;
    quantity: string | number;
    unitCost: string | number;
    gstRate?: string | number;
    taxableValue?: string | number;
    product?: { productCode?: string; description?: string } | null;
    account?: { id: string; code: string; name: string } | null;
    dimensions?: Record<string, string> | null;
  }[];
  /** Left out by the API without supplier_payment:read (ASVS V8.2.1). */
  payments?: { id: string; paymentNumber: string; paymentDate: string; amount: string | number; method?: string | null; currency?: string | null }[];
  /** An import of goods (accounting 9.4): the bills of entry its goods cleared customs on. */
  billsOfEntry?: { id: string; number: string; date: string; portCode: string; customsDuty: string | number; igst: string | number; cess: string | number; totalAmount: string | number; status: 'POSTED' | 'VOID' }[];
};

export type PaymentDetail = Payment & {
  invoiceId: string;
  currency?: string | null;
  reversedAt?: string | null;
  reversalReason?: string | null;
  paymentEntryId?: string | null;
  invoice?: Payment['invoice'] & { customerId?: string; customer?: { id: string; customerName: string } | null };
  shop?: { id: string; shopName: string } | null;
};

export type SupplierPaymentDetail = SupplierPayment & {
  reversedAt?: string | null;
  reversalReason?: string | null;
  paymentEntryId?: string | null;
  supplierBill?: SupplierPayment['supplierBill'] & { supplierId?: string; supplier?: { id: string; supplierName: string } | null };
  shop?: { id: string; shopName: string } | null;
};

const body = <T,>(res: { data: unknown }) => apiData<T>(res);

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

export function useSupplierBillDetail(id: string | undefined) {
  return useQuery({
    queryKey: ['supplier-bills', 'detail', id],
    queryFn: async () => body<SupplierBillDetail>(await api.get(`/supplier-bills/${id}`)),
    enabled: Boolean(id),
    retry: false,
  });
}

export function usePaymentDetail(id: string | undefined) {
  return useQuery({
    queryKey: ['payments', 'detail', id],
    queryFn: async () => body<PaymentDetail>(await api.get(`/payments/${id}`)),
    enabled: Boolean(id),
    retry: false,
  });
}

export function useSupplierPaymentDetail(id: string | undefined) {
  return useQuery({
    queryKey: ['supplier-payments', 'detail', id],
    queryFn: async () => body<SupplierPaymentDetail>(await api.get(`/supplier-payments/${id}`)),
    enabled: Boolean(id),
    retry: false,
  });
}

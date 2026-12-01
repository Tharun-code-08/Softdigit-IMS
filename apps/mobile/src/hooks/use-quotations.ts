import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { soKeys } from '@/lib/query-keys';

export type QuotationStatus = 'DRAFT' | 'SENT' | 'ACCEPTED' | 'USER_REQUESTED' | 'CANCELLED' | 'CONVERTED';

export type Quotation = {
  id: string;
  quoteNumber: string;
  quoteDate: string;
  validUntil: string | null;
  status: QuotationStatus;
  totalValue: string | number;
  remarks: string | null;
  shopId: string;
  salesOrderId: string | null;
  customer: { id: string; customerName: string; email?: string | null } | null;
  items?: { id: string; quantity: string | number; uom: string; unitPrice: string | number; lineValue: string | number; product?: { productCode: string; description: string } | null }[];
};

export const quoteKeys = {
  all: ['sales-quotations'] as const,
  list: () => [...quoteKeys.all, 'list'] as const,
  detail: (id: string) => [...quoteKeys.all, 'detail', id] as const,
};

export function useQuotations() {
  return useQuery({
    queryKey: quoteKeys.list(),
    queryFn: async () => {
      const rows = unwrapData<Quotation[]>((await api.get('/sales-quotations')).data);
      return Array.isArray(rows) ? rows : [];
    },
  });
}

export function useQuotation(id: string) {
  return useQuery({
    queryKey: quoteKeys.detail(id),
    queryFn: async () => unwrapData<Quotation>((await api.get(`/sales-quotations/${id}`)).data),
    enabled: !!id,
  });
}

export type QuotationBody = { customerId: string; quoteDate: string; validUntil?: string; items: { productId: string; quantity: number; unitPrice: number; uom?: string }[] };

/** Saves a draft quotation; the key makes a retry return the quotation it already made (A16). */
export function useCreateQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: QuotationBody }) =>
      unwrapData<Quotation>((await api.post('/sales-quotations', body, { headers: { 'x-idempotency-key': key } })).data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: quoteKeys.all }),
  });
}

/** Send (email to the customer), accept, cancel, or turn into a sales order. */
export function useQuotationAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action }: { id: string; action: 'send' | 'accept' | 'cancel' | 'convert-to-sales-order' }) =>
      unwrapData<Quotation>((await api.post(`/sales-quotations/${id}/${action}`)).data),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: quoteKeys.all });
      void qc.invalidateQueries({ queryKey: soKeys.all });
    },
  });
}

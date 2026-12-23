import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { SentVia } from '@/lib/document-send-result';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';

export type SalesQuotationItem = {
  id: string;
  productId: string;
  quantity: string | number;
  uom: string;
  unitPrice: string | number;
  lineValue: string | number;
  /** B3.1c-2: as entered, when not in the stock unit (quantity, uom and unitPrice are then the stock unit's). */
  entryUom?: string | null;
  entryQuantity?: string | number | null;
  entryRate?: string | number | null;
  product?: { id: string; productCode?: string; description?: string };
};

/** Who a sent quotation's email went to, and how it went out (see SentVia). */
export type QuotationEmailDelivery = {
  to: string;
  sentVia?: SentVia;
};

export type SalesQuotation = {
  id: string;
  quoteNumber: string;
  quoteDate: string;
  validUntil?: string | null;
  status: string;
  customerId: string;
  shopId: string;
  totalValue?: string | number | null;
  customerRequestedTotal?: string | number | null;
  customerRequestNote?: string | null;
  salesOrderId?: string | null;
  customer?: { id: string; customerCode?: string; customerName: string; email?: string | null };
  items?: SalesQuotationItem[];
  salesOrder?: { id: string; soNumber: string; status: string } | null;
  emailDelivery?: QuotationEmailDelivery;
  /** Set when the quotation went on the shop's WhatsApp instead of (or as well as) email. */
  whatsappDelivery?: { to: string };
};

export type CreateSalesQuotationPayload = {
  shopId?: string;
  customerId: string;
  quoteDate?: string;
  validUntil?: string;
  remarks?: string;
  items: Array<{ productId: string; quantity: number; uom?: string; unitPrice: number }>;
};

export type UpdateSalesQuotationPayload = Partial<CreateSalesQuotationPayload>;

const keys = {
  all: ['sales-quotations'] as const,
  list: () => [...keys.all, 'list'] as const,
};

export function useSalesQuotations(customerId?: string) {
  return useQuery({
    queryKey: customerId ? [...keys.list(), customerId] : keys.list(),
    queryFn: async () => {
      const res = await api.get('/sales-quotations', {
        params: customerId ? { customer_id: customerId } : undefined,
      });
      return (res.data.data ?? []) as SalesQuotation[];
    },
  });
}

export function useCreateSalesQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateSalesQuotationPayload) => {
      const res = await api.post('/sales-quotations', payload);
      return res.data.data as SalesQuotation;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: ['sales-orders'] });
    },
  });
}

export function useSendSalesQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-quotations/${id}/send`);
      return res.data.data as SalesQuotation;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useAcceptSalesQuotation() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-quotations/${id}/accept`);
      return res.data.data as SalesQuotation;
    },
    optimistic: (id) => patchIn(keys.all, id, { status: 'ACCEPTED' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useConvertSalesQuotationToOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-quotations/${id}/convert-to-sales-order`);
      return res.data.data as SalesQuotation;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.all });
      qc.invalidateQueries({ queryKey: ['sales-orders'] });
    },
  });
}

export function useUpdateSalesQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, payload }: { id: string; payload: UpdateSalesQuotationPayload }) => {
      const res = await api.patch(`/sales-quotations/${id}`, payload);
      return res.data.data as SalesQuotation;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useResendSalesQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-quotations/${id}/resend`);
      return res.data.data as SalesQuotation;
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

export function useCancelSalesQuotation() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-quotations/${id}/cancel`);
      return res.data.data as SalesQuotation;
    },
    optimistic: (id) => patchIn(keys.all, id, { status: 'CANCELLED' }),
    onSuccess: () => qc.invalidateQueries({ queryKey: keys.all }),
  });
}

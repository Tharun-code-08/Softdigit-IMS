import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { soKeys } from '@/lib/query-keys';
import { whatsAppKeys } from '@/hooks/use-whatsapp';
import type { QuoteSendBy } from '@/lib/quotation-actions';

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
  /** One quote only: how it can reach the customer. */
  sendBy?: QuoteSendBy;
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

export type QuotationAction = 'send' | 'resend' | 'accept' | 'cancel' | 'convert-to-sales-order';
/** What a send answers with, when something carried it at once. */
export type QuotationReply = Quotation & { emailDelivery?: { to?: string } | null; whatsappDelivery?: { to?: string } | null };

/**
 * Send, send again, accept, cancel, or turn into a sales order. The answer is not kept as the quote: it is read again,
 * as only that says how it can be sent.
 */
export function useQuotationAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, action, agreedInPerson }: { id: string; action: QuotationAction; agreedInPerson?: boolean }) =>
      unwrapData<QuotationReply>((await api.post(`/sales-quotations/${id}/${action}`, agreedInPerson ? { agreedInPerson } : undefined)).data),
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: quoteKeys.all });
      void qc.invalidateQueries({ queryKey: soKeys.all });
      // A send may have gone on WhatsApp: its history must show it before anyone sends another.
      void qc.invalidateQueries({ queryKey: whatsAppKeys.sends });
    },
  });
}

/** Deletes a draft. Its own page is not read again: there is nothing left to read. */
export function useDeleteQuotation() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/sales-quotations/${id}`);
    },
    onSuccess: (_, id) => {
      qc.removeQueries({ queryKey: quoteKeys.detail(id) });
      void qc.invalidateQueries({ queryKey: quoteKeys.list() });
    },
  });
}

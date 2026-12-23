import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { mergeIn, useOptimisticMutation } from '@/lib/optimistic';

/** Document kinds sent on the workspace's own WhatsApp number. */
export type WhatsAppDocumentKind = 'invoice' | 'payment' | 'sales-order' | 'sales-quotation';
export const WHATSAPP_DOCUMENT_KINDS: readonly string[] = ['invoice', 'payment', 'sales-order', 'sales-quotation'];

export function isWhatsAppDocumentKind(kind: string): kind is WhatsAppDocumentKind {
  return WHATSAPP_DOCUMENT_KINDS.includes(kind);
}

export type DocumentWhatsAppRow = {
  id: string;
  recipient: string | null;
  /** QUEUED | SENT | DELIVERED | READ | FAILED | SKIPPED */
  status: string;
  /** AUTO | MANUAL | RESEND */
  trigger: string;
  lastError: string | null;
  sentAt: string | null;
  deliveredAt: string | null;
  readAt: string | null;
  createdAt: string;
};

export type DocumentWhatsAppHistory = {
  /** Whether the workspace can send on WhatsApp now (plan and a connected number). */
  available: boolean;
  history: DocumentWhatsAppRow[];
};

export type CustomerWhatsAppConsent = {
  available: boolean;
  number: string | null;
  state: 'PENDING' | 'OPTED_IN' | 'OPTED_OUT';
  allowed: boolean;
  changedAt: string | null;
};

const historyKey = (kind: string, id: string | null | undefined) => ['document-whatsapp', kind, id] as const;

export function useDocumentWhatsApp(kind: WhatsAppDocumentKind, id: string | null | undefined) {
  return useQuery({
    queryKey: historyKey(kind, id),
    enabled: Boolean(id),
    queryFn: async () => apiData<DocumentWhatsAppHistory>(await api.get(`/whatsapp-documents/${kind}/${id}`)),
    // Ticks arrive from Meta a few seconds after sending; look again while something is on its way.
    refetchInterval: (query) =>
      query.state.data?.history.some((row) => row.status === 'QUEUED' || row.status === 'SENT') ? 15_000 : false,
  });
}

export function useSendDocumentWhatsApp(kind: WhatsAppDocumentKind, id: string) {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => apiData<DocumentWhatsAppRow>(await api.post(`/whatsapp-documents/${kind}/${id}/send`)),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: historyKey(kind, id) }),
  });
}

const consentKey = (customerId: string) => ['customer-whatsapp-consent', customerId] as const;

export function useCustomerWhatsAppConsent(customerId: string) {
  return useQuery({
    queryKey: consentKey(customerId),
    queryFn: async () => apiData<CustomerWhatsAppConsent>(await api.get(`/whatsapp-documents/customers/${customerId}/consent`)),
  });
}

export function useSetCustomerWhatsAppConsent(customerId: string) {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (allowed: boolean) =>
      apiData<CustomerWhatsAppConsent>(await api.put(`/whatsapp-documents/customers/${customerId}/consent`, { allowed })),
    optimistic: (allowed) => mergeIn(consentKey(customerId), { allowed }),
    onSuccess: (data) => queryClient.setQueryData(consentKey(customerId), data),
  });
}

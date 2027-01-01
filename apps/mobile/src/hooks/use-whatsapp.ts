import { useIsFocused } from 'expo-router';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { unwrapData } from '@/lib/envelope';
import { NotSentError } from '@/lib/errors';
import { isOnline } from '@/lib/network';
import { ticksExpected, type WhatsAppConsent, type WhatsAppHistory, type WhatsAppKind, type WhatsAppRow } from '@/lib/whatsapp-send';

export const whatsAppKeys = {
  /** Every document's sends: a till bill's sends also show on its invoice. */
  sends: ['document-whatsapp'] as const,
  history: (kind: WhatsAppKind, id: string) => [...whatsAppKeys.sends, kind, id] as const,
  consent: (customerId: string) => ['customer-whatsapp-consent', customerId] as const,
};

export function useWhatsAppHistory(kind: WhatsAppKind, id: string) {
  const isFocused = useIsFocused();
  return useQuery({
    queryKey: whatsAppKeys.history(kind, id),
    enabled: !!id,
    subscribed: useInFront(whatsAppKeys.history(kind, id)),
    retry: false,
    queryFn: async () => {
      const data = unwrapData<WhatsAppHistory>((await api.get(`/whatsapp-documents/${kind}/${id}`)).data);
      return { available: data?.available === true, history: Array.isArray(data?.history) ? data.history : [] };
    },
    // Ticks arrive a little after sending; look again while something is on its way.
    refetchInterval: (query) => (isFocused && query.state.data && ticksExpected(query.state.data.history) ? 15_000 : false),
  });
}

/** Every call is a real message, so it is never repeated by itself: a person reads the history and decides. */
export function useSendWhatsApp(kind: WhatsAppKind, id: string) {
  const qc = useQueryClient();
  return useMutation({
    retry: false,
    mutationFn: async (mobile: string | undefined) => {
      if (!isOnline()) throw new NotSentError('You’re offline. Nothing was sent.');
      return unwrapData<WhatsAppRow>((await api.post(`/whatsapp-documents/${kind}/${id}/send`, mobile ? { mobile } : {})).data);
    },
    onSettled: () => qc.invalidateQueries({ queryKey: whatsAppKeys.sends }),
  });
}

export function useWhatsAppConsent(customerId: string | null) {
  return useQuery({
    queryKey: whatsAppKeys.consent(customerId ?? ''),
    enabled: !!customerId,
    retry: false,
    queryFn: async () => unwrapData<WhatsAppConsent>((await api.get(`/whatsapp-documents/customers/${customerId}/consent`)).data),
  });
}

export function useSetWhatsAppConsent(customerId: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (allowed: boolean) =>
      unwrapData<WhatsAppConsent>((await api.put(`/whatsapp-documents/customers/${customerId}/consent`, { allowed })).data),
    onSuccess: (data) => qc.setQueryData(whatsAppKeys.consent(customerId), data),
    onError: () => void qc.invalidateQueries({ queryKey: whatsAppKeys.consent(customerId) }),
  });
}

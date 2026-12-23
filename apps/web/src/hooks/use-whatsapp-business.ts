import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { mergeIn, useOptimisticMutation } from '@/lib/optimistic';

const BASE = '/settings/whatsapp-business';

export type WhatsAppConnection = {
  id: string;
  wabaId: string | null;
  phoneNumberId: string;
  displayPhone: string | null;
  verifiedName: string | null;
  mode: 'CLOUD' | 'COEXISTENCE' | null;
  lastError: string | null;
  connectedAt: string;
};

export type WhatsAppBusinessOverview = {
  /** False until the server has the Meta app and its Embedded Signup configuration. */
  available: boolean;
  planAllowed: boolean;
  requiredPlan: string;
  appId: string | null;
  configId: string | null;
  connection: WhatsAppConnection | null;
  /** The number documents go from while the workspace has none of its own; null when there is no such number. */
  defaultSender: { verifiedName: string | null; displayPhone: string | null } | null;
  /** What documents go from now; `own` when it is the workspace's own number. */
  sendingFrom: { verifiedName: string | null; displayPhone: string | null; own: boolean } | null;
  /** The message templates in the sending account, by document kind. Meta must approve each one. */
  templates: Array<{ kind: string; name: string; status: string; rejectedReason: string | null }>;
  documentKinds: string[];
  documentOptions: Array<{ key: string; label: string }>;
};

export type ConnectWhatsAppInput = { code: string; wabaId: string; phoneNumberId: string; mode: 'CLOUD' | 'COEXISTENCE' };

const key = ['whatsapp-business'] as const;

export function useWhatsAppBusiness() {
  return useQuery({
    queryKey: key,
    queryFn: async () => apiData(await api.get(BASE)) as WhatsAppBusinessOverview,
  });
}

export function useConnectWhatsAppBusiness() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (input: ConnectWhatsAppInput) => apiData(await api.post(`${BASE}/connect`, input)) as WhatsAppConnection,
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

export function useDisconnectWhatsAppBusiness() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => apiData(await api.delete(`${BASE}/connection`)) as { disconnected: boolean },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

export function useUpdateWhatsAppDocuments() {
  const queryClient = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (documentKinds: string[]) =>
      apiData(await api.put(`${BASE}/documents`, { documentKinds })) as { documentKinds: string[] },
    optimistic: (documentKinds) => mergeIn(key, { documentKinds }),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: key }),
  });
}

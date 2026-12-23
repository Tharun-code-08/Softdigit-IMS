import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B6.2b: a company webhook endpoint (never its secret). */
export type WebhookEndpoint = {
  id: string;
  url: string;
  description: string | null;
  events: string[];
  isActive: boolean;
  disabledReason: string | null;
  secretHint: string;
  consecutiveFailures: number;
  lastSuccessAt: string | null;
  lastFailureAt: string | null;
  createdAt: string;
  createdBy: { id: string; name: string };
};
export type WebhookEvent = { type: string; label: string };
export type WebhookList = { endpoints: WebhookEndpoint[]; events: WebhookEvent[]; limit: number };
/** Made or rotated: the only time the secret is sent. */
export type WebhookWithSecret = WebhookEndpoint & { secret: string };
export type WebhookDeliveryStatus = 'PENDING' | 'SUCCEEDED' | 'FAILED' | 'DEAD';
export type WebhookDelivery = {
  id: string;
  endpointId: string;
  eventId: string;
  eventType: string;
  status: WebhookDeliveryStatus;
  attempts: number;
  nextAttemptAt: string | null;
  lastStatusCode: number | null;
  lastError: string | null;
  durationMs: number | null;
  deliveredAt: string | null;
  createdAt: string;
};

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? 'anon');
}

const listKey = (tenant: string) => ['webhooks', tenant] as const;

export function useWebhooks() {
  const tenant = useTenant();
  return useQuery({ queryKey: listKey(tenant), queryFn: async () => apiData<WebhookList>(await api.get('/api-access/webhooks')) });
}

export function useWebhookDeliveries(endpointId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['webhooks', tenant, 'deliveries', endpointId],
    enabled: Boolean(endpointId),
    queryFn: async () => apiData<WebhookDelivery[]>(await api.get(`/api-access/webhooks/${endpointId}/deliveries`)),
  });
}

function useWebhookMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  const tenant = useTenant();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: ['webhooks', tenant] }) });
}

export const useCreateWebhook = () =>
  useWebhookMutation(async (input: { url: string; events: string[]; description?: string }) => apiData<WebhookWithSecret>(await api.post('/api-access/webhooks', input)));
export const useUpdateWebhook = () =>
  useWebhookMutation(async ({ id, ...input }: { id: string; url?: string; events?: string[]; description?: string; isActive?: boolean }) => apiData<WebhookEndpoint>(await api.patch(`/api-access/webhooks/${id}`, input)), ({ id, ...input }) => patchIn(['webhooks'], id, input));
export const useRotateWebhookSecret = () => useWebhookMutation(async (id: string) => apiData<WebhookWithSecret>(await api.post(`/api-access/webhooks/${id}/rotate-secret`, {})));
export const useDeleteWebhook = () => useWebhookMutation(async (id: string) => apiData<{ id: string }>(await api.delete(`/api-access/webhooks/${id}`)), (id) => removeIn(['webhooks'], id));
export const useTestWebhook = () => useWebhookMutation(async (id: string) => apiData<WebhookDelivery>(await api.post(`/api-access/webhooks/${id}/test`, {})));
export const useRetryWebhookDelivery = () => useWebhookMutation(async (id: string) => apiData<WebhookDelivery>(await api.post(`/api-access/webhooks/deliveries/${id}/retry`, {})));

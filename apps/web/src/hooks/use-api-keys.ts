import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { patchIn, useOptimisticMutation } from '@/lib/optimistic';

/** B6.2a: a company API key as listed (never the key itself). */
export type ApiKey = {
  id: string;
  name: string;
  prefix: string;
  permissions: string[];
  createdAt: string;
  createdBy: { id: string; name: string; email: string };
  expiresAt: string | null;
  lastUsedAt: string | null;
  lastUsedIp: string | null;
  revokedAt: string | null;
  revokedBy: { id: string; name: string } | null;
  status: 'ACTIVE' | 'EXPIRED' | 'REVOKED';
};
export type ApiKeyList = { keys: ApiKey[]; grantable: string[]; denied: string[]; limit: number; maxDays: number };
/** A key just made: the only time the key itself is sent. */
export type CreatedApiKey = ApiKey & { key: string };

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? 'anon');
}

export const apiKeyQueryKey = (tenant: string) => ['api-keys', tenant] as const;

export function useApiKeys() {
  const tenant = useTenant();
  return useQuery({ queryKey: apiKeyQueryKey(tenant), queryFn: async () => apiData<ApiKeyList>(await api.get('/api-access/keys')) });
}

export function useCreateApiKey() {
  const qc = useQueryClient();
  const tenant = useTenant();
  return useMutation({
    mutationFn: async (input: { name: string; permissions: string[]; expiresAt?: string }) => apiData<CreatedApiKey>(await api.post('/api-access/keys', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: apiKeyQueryKey(tenant) }),
  });
}

export function useRevokeApiKey() {
  const qc = useQueryClient();
  const tenant = useTenant();
  return useOptimisticMutation({
    mutationFn: async (id: string) => apiData<ApiKey>(await api.post(`/api-access/keys/${id}/revoke`, {})),
    optimistic: (id) => patchIn(apiKeyQueryKey(tenant), id, { status: 'REVOKED', revokedAt: new Date().toISOString() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: apiKeyQueryKey(tenant) }),
  });
}

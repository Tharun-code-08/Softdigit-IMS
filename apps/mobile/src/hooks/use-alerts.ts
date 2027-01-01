import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import type { AlertEvent } from '@/lib/alerts';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { alertKeys } from '@/lib/query-keys';

/**
 * The newest alerts of one shop, or with '' of every shop that the person may see: a hundred at most, as the server sends no more.
 * `shopId` only with a server that knows it (`alerts-by-shop`).
 */
export function useAlerts(shopId: string) {
  return useQuery({
    queryKey: alertKeys.list(shopId),
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/alerts', { params: shopId ? { shop_id: shopId } : undefined })).data);
      return Array.isArray(rows) ? (rows as AlertEvent[]) : [];
    },
    staleTime: QUERY_STALE_TIME.alerts,
    subscribed: useInFront(alertKeys.list(shopId)),
  });
}

/** Has the server look for low stock and the like now. Within an hour it answers the same again. */
export function useRunAlertChecks() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async () => Number(unwrapData<{ generated?: number } | null>((await api.post('/alerts/run-checks')).data)?.generated ?? 0),
    onSuccess: () => queryClient.invalidateQueries({ queryKey: alertKeys.all }),
  });
}

export function useMarkAlertRead() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/alerts/${id}/read`);
    },
    onSuccess: () => queryClient.invalidateQueries({ queryKey: alertKeys.all }),
  });
}

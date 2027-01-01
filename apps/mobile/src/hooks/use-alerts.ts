import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { AlertEvent } from '@/lib/alerts';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { alertKeys } from '@/lib/query-keys';

/** The last hundred alerts of every shop that the person may see. The server sends no more. */
export function useAlerts() {
  return useQuery({
    queryKey: alertKeys.list(),
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/alerts')).data);
      return Array.isArray(rows) ? (rows as AlertEvent[]) : [];
    },
    staleTime: QUERY_STALE_TIME.alerts,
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

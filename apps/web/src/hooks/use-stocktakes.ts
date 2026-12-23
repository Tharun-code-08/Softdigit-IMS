import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { CountDetail, CountLine, CountSummary } from '@/lib/stocktake';
import { mergeIn, useOptimisticMutation } from '@/lib/optimistic';

export const stocktakeKeys = {
  all: ['stocktakes'] as const,
  list: (shopId: string) => ['stocktakes', 'list', shopId] as const,
  detail: (id: string) => ['stocktakes', 'detail', id] as const,
  approvers: (shopId: string) => ['stocktakes', 'approvers', shopId] as const,
  settings: ['stocktakes', 'settings'] as const,
};

export type CountThresholds = { largeUnits: number; largePercent: number; largeValue: number };

export function useStocktakeList(shopId: string) {
  return useQuery({
    queryKey: stocktakeKeys.list(shopId),
    queryFn: async () => apiData<CountSummary[]>(await api.get('/stocktakes', { params: { summary: true, ...(shopId ? { shop_id: shopId } : {}) } })),
  });
}

export function useStocktake(id: string) {
  return useQuery({
    queryKey: stocktakeKeys.detail(id),
    queryFn: async () => apiData<CountDetail>(await api.get(`/stocktakes/${id}`)),
    enabled: Boolean(id),
    // A count is edited here; a refetch on every tab switch would only disturb typing.
    refetchOnWindowFocus: false,
  });
}

export function useApprovers(shopId: string) {
  return useQuery({
    queryKey: stocktakeKeys.approvers(shopId),
    queryFn: async () => apiData<{ id: string; name: string; role: string }[]>(await api.get('/stocktakes/approvers', { params: shopId ? { shop_id: shopId } : {} })),
  });
}

export function useCountSettings() {
  return useQuery({ queryKey: stocktakeKeys.settings, queryFn: async () => apiData<CountThresholds>(await api.get('/stocktakes/settings')) });
}

export function useSaveCountSettings() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (values: CountThresholds) => apiData<CountThresholds>(await api.put('/stocktakes/settings', values)),
    optimistic: (values) => mergeIn(stocktakeKeys.settings, values),
    onSuccess: (saved) => qc.setQueryData(stocktakeKeys.settings, saved),
  });
}

export function useCreateStocktake() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (body: Record<string, unknown>) => apiData<{ id: string; sessionNumber: string }>(await api.post('/stocktakes', body)),
    onSuccess: () => qc.invalidateQueries({ queryKey: stocktakeKeys.all }),
  });
}

/** An action on one count (start, submit, approve, …). The count is read again whether it worked or not. */
export function useCountAction(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ action, body }: { action: 'start' | 'submit' | 'approve' | 'recount' | 'reject' | 'cancel' | 'post' | 'take-over'; body?: object }) => api.post(`/stocktakes/${id}/${action}`, body ?? {}),
    onSettled: () => qc.invalidateQueries({ queryKey: stocktakeKeys.all }),
  });
}

export type LinePatch = { countedQty?: number; notes?: string; serialNumbers?: string[] };

/** Saves one line and puts the answer into the count on screen, without reading thousands of lines again. */
export function useSaveLine(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ itemId, patch }: { itemId: string; patch: LinePatch }) => apiData<CountLine>(await api.patch(`/stocktakes/${id}/items/${itemId}`, patch)),
    onSuccess: (saved, { itemId }) => {
      qc.setQueryData<CountDetail>(stocktakeKeys.detail(id), (current) =>
        current
          ? {
              ...current,
              status: current.status === 'DRAFT' ? 'COUNTING' : current.status,
              items: current.items.map((line) => (line.id === itemId ? { ...line, ...saved, serialTracked: saved.serialTracked ?? line.serialTracked, serialOnHand: saved.serialOnHand ?? line.serialOnHand } : line)),
            }
          : current,
      );
      // A serial-numbered line needs the shop's serial figures, which only the whole count carries.
      if (saved.product?.isSerialised) void qc.invalidateQueries({ queryKey: stocktakeKeys.detail(id) });
    },
  });
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys, dashboardKeys, productKeys } from '@/lib/query-keys';
import { toStocktake, toStocktakeItem, type CountType, type LineReason, type Stocktake } from '@/lib/stock-count';
import { idempotencyHeaders } from '@/lib/save-once';

/**
 * Stock counts use the API's stocktake workflow:
 * DRAFT -> COUNTING (the first saved count) -> PENDING_APPROVAL (submitted) -> POSTED. The approver's
 * "Approve and post" is one step; REJECTED means "Recount required" and can be counted again.
 * A count never overwrites stock: posting adds the difference to the stock ledger.
 * Statuses, labels and the rules the screens use are in `@/lib/stock-count`.
 */
export const stockCountKeys = {
  all: ['stock-count'] as const,
  list: () => [...stockCountKeys.all, 'list'] as const,
  detail: (id: string) => [...stockCountKeys.all, 'detail', id] as const,
  approvers: () => [...stockCountKeys.all, 'approvers'] as const,
};

/** Every count with its totals but not its lines: a full count has thousands of them. */
export function useStocktakes(shopId?: string) {
  return useQuery({
    queryKey: [...stockCountKeys.list(), shopId ?? 'all'],
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/stocktakes', { params: { summary: 'true', ...(shopId ? { shop_id: shopId } : {}) } })).data);
      return Array.isArray(rows) ? rows.map((row) => toStocktake(row as Record<string, unknown>)) : [];
    },
    staleTime: 10_000,
  });
}

/** One count with its lines. The system quantity comes back hidden while the person is counting. */
export function useStocktake(id: string) {
  return useQuery({
    queryKey: stockCountKeys.detail(id),
    enabled: !!id,
    queryFn: async () => toStocktake(unwrapData<Record<string, unknown>>((await api.get(`/stocktakes/${id}`)).data)),
    staleTime: 5_000,
  });
}

export type CreateStocktakePayload = {
  countType: CountType;
  categoryFilter?: string;
  approvalAssigneeId: string;
  remarks?: string;
};

/**
 * Counts, the approvals inbox and (when stock moved) products and the dashboard all change with a count.
 * Called after every action so the next screen shows the server's state, not a guess.
 */
function useStocktakeMutation<TArgs, TResult = unknown>(run: (args: TArgs) => Promise<TResult>, touchesStock = false) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: run,
    // Also after a failure: a lost answer does not mean nothing happened.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: stockCountKeys.all });
      void qc.invalidateQueries({ queryKey: approvalKeys.all });
      if (touchesStock) {
        void qc.invalidateQueries({ queryKey: productKeys.all });
        void qc.invalidateQueries({ queryKey: dashboardKeys.all });
      }
    },
  });
}

export type NewStocktake = CreateStocktakePayload & { counterId: string };

export function useCreateStocktake() {
  return useStocktakeMutation(async ({ key, body }: { key: string; body: NewStocktake }): Promise<Stocktake> => {
    const { counterId, ...rest } = body;
    const res = await api.post('/stocktakes', { ...rest, assignedCounterIds: [counterId] }, { headers: idempotencyHeaders(key) });
    return toStocktake(unwrapData<Record<string, unknown>>(res.data));
  });
}

/**
 * Starts counting. When other counts hold some of the products, the API refuses (STOCK_COUNT_CLASH)
 * unless the person has agreed to leave those products out.
 */
export function useStartStocktake() {
  return useStocktakeMutation(async ({ id, excludeClashes }: { id: string; excludeClashes?: boolean }) =>
    api.post(`/stocktakes/${id}/start`, excludeClashes ? { excludeClashes: true } : {}),
  );
}

type LineSave = { stocktakeId: string; itemId: string; body: { countedQty: number } | { serialNumbers: string[] } };

/**
 * Saves one line. A full count has thousands of lines, so the saved line is put into the count already on the
 * screen instead of loading the whole count again after every save. Each saved quantity takes a fresh system figure
 * on the server, so only save a number that changed.
 */
function useSaveLine() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ stocktakeId, itemId, body }: LineSave) =>
      toStocktakeItem(unwrapData<Record<string, unknown>>((await api.patch(`/stocktakes/${stocktakeId}/items/${itemId}`, body)).data)),
    onSuccess: (saved, { stocktakeId }) => {
      qc.setQueryData<Stocktake>(stockCountKeys.detail(stocktakeId), (count) => {
        if (!count) return count;
        const items = count.items.map((item) => (item.id === saved.id ? { ...item, ...saved } : item));
        // The first saved count starts a draft count.
        return { ...count, status: count.status === 'DRAFT' ? 'COUNTING' : count.status, items, countedCount: items.filter((i) => i.counted).length };
      });
      void qc.invalidateQueries({ queryKey: stockCountKeys.list() });
    },
  });
}

export function useCountItem() {
  const save = useSaveLine();
  return { ...save, mutateAsync: (v: { stocktakeId: string; itemId: string; countedQty: number }) => save.mutateAsync({ stocktakeId: v.stocktakeId, itemId: v.itemId, body: { countedQty: v.countedQty } }) };
}

/** Mobile 3.4: the serials missing or found on a counted line (one per unit of the difference). */
export function useCountSerials() {
  const save = useSaveLine();
  return { ...save, mutateAsync: (v: { stocktakeId: string; itemId: string; serialNumbers: string[] }) => save.mutateAsync({ stocktakeId: v.stocktakeId, itemId: v.itemId, body: { serialNumbers: v.serialNumbers } }) };
}

/** `zeroUncounted` records every line not yet counted as 0; the screen asks first. */
export function useSubmitStocktake() {
  return useStocktakeMutation(async ({ id, zeroUncounted }: { id: string; zeroUncounted?: boolean }) =>
    api.post(`/stocktakes/${id}/submit`, zeroUncounted ? { zeroUncounted: true } : {}),
  );
}

/** Approve and post, in one step. The approver gives a reason for every line that differs. */
export function useApproveStocktake() {
  return useStocktakeMutation(
    async ({ id, reasons }: { id: string; reasons: LineReason[] }) => api.post(`/stocktakes/${id}/approve`, { reasons }),
    true,
  );
}

/** Sends the count back to be counted again ("Recount required"). */
export function useRejectStocktake() {
  return useStocktakeMutation(async ({ id, reason }: { id: string; reason: string }) => api.post(`/stocktakes/${id}/reject`, { reason }));
}

/** Stops a count before it is posted: nothing moves and its products are free again. */
export function useCancelStocktake() {
  return useStocktakeMutation(async ({ id, reason }: { id: string; reason: string }) => api.post(`/stocktakes/${id}/cancel`, { reason }));
}

/** Only for a count approved before approving also posted. */
export function usePostStocktake() {
  return useStocktakeMutation(async (id: string) => api.post(`/stocktakes/${id}/post`), true);
}

export type Approver = { id: string; name: string; role: string };

/**
 * People who may approve a count in this shop. The server checks stock permission and shop access,
 * so nobody is offered who would then be refused; the person starting the count is left out.
 */
export function useApprovers(enabled: boolean) {
  return useQuery({
    queryKey: stockCountKeys.approvers(),
    enabled,
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/stocktakes/approvers')).data);
      return (Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []).map(
        (u): Approver => ({ id: String(u.id ?? ''), name: String(u.name ?? ''), role: String(u.role ?? '') }),
      );
    },
  });
}

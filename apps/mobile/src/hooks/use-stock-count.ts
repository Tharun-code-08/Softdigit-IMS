import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import type { NewStocktake } from '@/lib/count-form';
import { unwrapData } from '@/lib/envelope';
import { inShop } from '@/lib/in-shop';
import { approvalKeys, dashboardKeys, productKeys, reportKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import { toStocktake, toStocktakeItem, type LineReason, type Stocktake, type StocktakeItem } from '@/lib/stock-count';
import { shopKey } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

/**
 * Stock counts use the API's stocktake workflow:
 * DRAFT -> COUNTING (the first saved count) -> PENDING_APPROVAL (submitted) -> POSTED. The approver's
 * "Approve and post" is one step; REJECTED means "Recount required" and can be counted again.
 * A count never overwrites stock: posting adds the difference to the stock ledger.
 * Statuses, labels and the rules the screens use are in `@/lib/stock-count`.
 */
type KeyShop = string | null | undefined;
export const stockCountKeys = {
  all: ['stock-count'] as const,
  lists: () => [...stockCountKeys.all, 'list'] as const,
  list: (shop: KeyShop) => [...stockCountKeys.lists(), shop ?? null] as const,
  detail: (id: string) => [...stockCountKeys.all, 'detail', id] as const,
  approvers: (shop: KeyShop) => [...stockCountKeys.all, 'approvers', shop ?? null] as const,
};

/** The shop that an answer is about: the server takes the one that the person works in where none is named, as both of these routes need one. */
function useShopAsked(shopId: string): KeyShop {
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  return shopId || shopKey(user, choice);
}

/** The counts of a shop with their totals but not their lines: a full count has thousands of them. `shopId` '': none is known yet. */
export function useStocktakes(shopId: string) {
  return useQuery({
    queryKey: stockCountKeys.list(useShopAsked(shopId)),
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/stocktakes', { params: { summary: 'true', ...(shopId ? { shop_id: shopId } : {}) } })).data);
      return Array.isArray(rows) ? rows.map((row) => toStocktake(row as Record<string, unknown>)) : [];
    },
    staleTime: 10_000,
  });
}

/** One count with its lines as it is now. The system quantity comes back hidden while the person is counting. */
export const readStocktake = async (id: string): Promise<Stocktake> => toStocktake(unwrapData<Record<string, unknown>>((await api.get(`/stocktakes/${id}`)).data));

export function useStocktake(id: string) {
  return useQuery({ queryKey: stockCountKeys.detail(id), enabled: !!id, subscribed: useInFront(stockCountKeys.detail(id)), queryFn: () => readStocktake(id), staleTime: 5_000 });
}

export type Approver = { id: string; name: string; role: string };

/**
 * People who may approve a count in this shop. The server checks stock permission and shop access,
 * so nobody is offered who would then be refused; the person starting the count is left out.
 */
export function useApprovers(shopId: string, enabled: boolean) {
  return useQuery({
    queryKey: stockCountKeys.approvers(useShopAsked(shopId)),
    enabled,
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/stocktakes/approvers', { params: shopId ? { shop_id: shopId } : {} })).data);
      return (Array.isArray(rows) ? (rows as Record<string, unknown>[]) : []).map((u): Approver => ({ id: String(u.id ?? ''), name: String(u.name ?? ''), role: String(u.role ?? '') }));
    },
  });
}

/** Makes a count. Without a shop, as an earlier version of the app kept it, it is made in the one the person belongs to, whichever they work in now. */
export async function postStocktake({ counterId, ...body }: NewStocktake, key: string): Promise<Stocktake> {
  const res = await api.post('/stocktakes', { ...body, assignedCounterIds: [counterId] }, { headers: { ...idempotencyHeaders(key), ...(body.shopId ? {} : inShop(null)) } });
  return toStocktake(unwrapData<Record<string, unknown>>(res.data));
}

/** Starts counting without the products that another count holds. */
export const startWithoutClashes = (id: string) => api.post(`/stocktakes/${id}/start`, { excludeClashes: true });

/**
 * Saves one line. A full count has thousands of lines, so the saved line is put into the count already on the
 * screen instead of loading the whole count again after every save. Each saved quantity takes a fresh system figure
 * on the server, so only save a number that changed. Saving the same number twice changes nothing more.
 */
export function useSaveCountLine(countId: string): (itemId: string, body: { countedQty: number } | { serialNumbers: string[] }) => Promise<StocktakeItem> {
  const queryClient = useQueryClient();
  return useCallback(async (itemId, body) => {
    const saved = toStocktakeItem(unwrapData<Record<string, unknown>>((await api.patch(`/stocktakes/${countId}/items/${itemId}`, body)).data));
    queryClient.setQueryData<Stocktake>(stockCountKeys.detail(countId), (count) => {
      if (!count) return count;
      const items = count.items.map((item) => (item.id === saved.id ? { ...item, ...saved } : item));
      // The first saved count starts a draft count.
      return { ...count, status: count.status === 'DRAFT' ? 'COUNTING' : count.status, items, countedCount: items.filter((i) => i.counted).length };
    });
    void queryClient.invalidateQueries({ queryKey: stockCountKeys.lists() });
    return saved;
  }, [queryClient, countId]);
}

type Headers = Record<string, string>;
/** The steps on a count, for hooks/use-step. `zeroUncounted` records every line not yet counted as 0; the page asks first. */
export const submitStocktake = (id: string, zeroUncounted: boolean, headers: Headers) => api.post(`/stocktakes/${id}/submit`, zeroUncounted ? { zeroUncounted: true } : {}, { headers });
/** Approve and post, in one step. The approver gives a reason for every line that differs. The server asks "Confirm it’s you". */
export const approveStocktake = (id: string, reasons: LineReason[], headers: Headers) => api.post(`/stocktakes/${id}/approve`, { reasons }, { headers });
/** Sends the count back to be counted again ("Recount required"). */
export const sendStocktakeBack = (id: string, reason: string, headers: Headers) => api.post(`/stocktakes/${id}/reject`, { reason }, { headers });
/** Stops a count before it is posted: nothing moves and its products are free again. */
export const cancelStocktake = (id: string, reason: string, headers: Headers) => api.post(`/stocktakes/${id}/cancel`, { reason }, { headers });
/** Only for a count approved before approving also posted. */
export const postStockAdjustments = (id: string, headers: Headers) => api.post(`/stocktakes/${id}/post`, undefined, { headers });

/** After a count was made or a step was taken: the lists, what waits for approval, the stock and the figures of Home. The page of the count reads itself. */
export function useRefreshStocktakes(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [stockCountKeys.lists(), approvalKeys.all, productKeys.all, dashboardKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

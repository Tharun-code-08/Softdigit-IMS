import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { mrKeys } from '@/hooks/use-material-requests';
import { usePagedList } from '@/hooks/use-paged-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { num } from '@/lib/fetch-page';
import { dashboardKeys, productKeys, reportKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import type { StockTransferBody } from '@/lib/stock-transfer-form';

type ShopRef = { id: string; shopName: string; shopNumber?: string };
type PlaceRef = { id: string; code: string; name: string };
type ProductRef = { id: string; productCode: string; description: string; uom: string };

export type StockTransfer = {
  id: string;
  transferNumber: string;
  transferDate: string;
  status: string;
  notes?: string | null;
  fromShopId: string;
  toShopId: string;
  fromShop?: ShopRef | null;
  toShop?: ShopRef | null;
  /** Only on a transfer that was read by itself. */
  fromStorageLocation?: PlaceRef | null;
  toStorageLocation?: PlaceRef | null;
  /** The material request it was made from. */
  materialRequestId?: string | null;
  itemCount?: number;
  postedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  items: Array<{ id: string; productId: string; quantity: number; uom: string; serialNumbers: string[]; product?: ProductRef | null }>;
};

export const transferKeys = {
  all: ['stock-transfers'] as const,
  lists: () => [...transferKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...transferKeys.lists(), filters] as const,
  detail: (id: string) => [...transferKeys.all, 'detail', id] as const,
};

function toTransfer(raw: unknown): StockTransfer {
  const r = raw as Record<string, unknown>;
  return {
    id: String(r.id ?? ''),
    transferNumber: String(r.transferNumber ?? ''),
    transferDate: String(r.transferDate ?? ''),
    status: String(r.status ?? 'DRAFT'),
    notes: (r.notes as string) ?? null,
    fromShopId: String(r.fromShopId ?? ''),
    toShopId: String(r.toShopId ?? ''),
    fromShop: (r.fromShop as ShopRef) ?? null,
    toShop: (r.toShop as ShopRef) ?? null,
    fromStorageLocation: (r.fromStorageLocation as PlaceRef) ?? null,
    toStorageLocation: (r.toStorageLocation as PlaceRef) ?? null,
    materialRequestId: (r.materialRequestId as string) ?? null,
    itemCount: r.itemCount != null ? num(r.itemCount) : undefined,
    postedAt: (r.postedAt as string) ?? null,
    createdAt: (r.createdAt as string) ?? null,
    updatedAt: (r.updatedAt as string) ?? null,
    items: Array.isArray(r.items)
      ? (r.items as Record<string, unknown>[]).map((item) => ({
          id: String(item.id ?? ''),
          productId: String(item.productId ?? ''),
          quantity: num(item.quantity),
          uom: String(item.uom ?? ''),
          serialNumbers: Array.isArray(item.serialNumbers) ? item.serialNumbers.map(String) : [],
          product: (item.product as ProductRef) ?? null,
        }))
      : [],
  };
}

/**
 * The transfers of all shops that somebody may see, page by page, or only those out of a shop or into it: the server takes both
 * together for transfers between these two. `search` only for a server that knows it (`document-search`): an older one refuses it.
 */
export function useStockTransferList({ status, search, fromShopId, toShopId }: { status?: string; search?: string; fromShopId?: string; toShopId?: string }) {
  const params = { status, search, from_shop_id: fromShopId, to_shop_id: toShopId };
  return usePagedList<StockTransfer>({
    queryKey: [...transferKeys.list(params), 'pages'],
    path: '/stock-transfers',
    params,
    sizeParam: 'take',
    map: toTransfer,
    rowId: (transfer) => transfer.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One transfer as it is now. */
export const readStockTransfer = async (id: string): Promise<StockTransfer> => toTransfer(unwrapData((await api.get(`/stock-transfers/${id}`)).data));

export function useStockTransfer(id: string) {
  return useQuery({ queryKey: transferKeys.detail(id), queryFn: () => readStockTransfer(id), enabled: !!id, subscribed: useInFront(transferKeys.detail(id)) });
}

/** Saves a draft; the key makes a retry return the transfer it already made. */
export const postStockTransfer = async (body: StockTransferBody, key: string): Promise<StockTransfer> => toTransfer(unwrapData((await api.post('/stock-transfers', body, { headers: idempotencyHeaders(key) })).data));

/** Moves the stock, for hooks/use-step. */
export const moveStockTransfer = (id: string, headers: Record<string, string>) => api.post(`/stock-transfers/${id}/post`, undefined, { headers });

/** Only for a server that can (`delete-stock-drafts`). */
export const deleteStockTransfer = (id: string, headers: Record<string, string>) => api.delete(`/stock-transfers/${id}`, { headers });

/** After a transfer was made, posted or deleted: the lists, the stock in both shops, the request it was made from and the figures of Home. The page of the transfer reads itself. */
export function useRefreshStockTransfers(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [transferKeys.lists(), mrKeys.all, productKeys.all, dashboardKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import type { DamageBody } from '@/lib/damage-form';
import { unwrapData } from '@/lib/envelope';
import { num } from '@/lib/fetch-page';
import { dashboardKeys, productKeys, reportKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

type ShopRef = { id: string; shopName: string; shopNumber?: string };
type ProductRef = { id: string; productCode: string; description: string; uom: string };

export type DamagedStock = {
  id: string;
  damageNumber: string;
  damageDate: string;
  status: string;
  shopId: string;
  productId: string;
  damagedQuantity: number;
  serialNumbers: string[];
  reason: string;
  remarks?: string | null;
  postedAt?: string | null;
  createdAt?: string | null;
  updatedAt?: string | null;
  shop?: ShopRef | null;
  product?: ProductRef | null;
};

export const damageKeys = {
  all: ['damaged-stock'] as const,
  lists: () => [...damageKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...damageKeys.lists(), filters] as const,
  detail: (id: string) => [...damageKeys.all, 'detail', id] as const,
};

function toDamage(raw: unknown): DamagedStock {
  const r = raw as Record<string, unknown>;
  return {
    id: String(r.id ?? ''),
    damageNumber: String(r.damageNumber ?? ''),
    damageDate: String(r.damageDate ?? ''),
    status: String(r.status ?? 'DRAFT'),
    shopId: String(r.shopId ?? ''),
    productId: String(r.productId ?? ''),
    damagedQuantity: num(r.damagedQuantity),
    serialNumbers: Array.isArray(r.serialNumbers) ? r.serialNumbers.map(String) : [],
    reason: String(r.reason ?? ''),
    remarks: (r.remarks as string) ?? null,
    postedAt: (r.postedAt as string) ?? null,
    createdAt: (r.createdAt as string) ?? null,
    updatedAt: (r.updatedAt as string) ?? null,
    shop: (r.shop as ShopRef) ?? null,
    product: (r.product as ProductRef) ?? null,
  };
}

/** The damage reports, page by page. `search` only for a server that knows it (`document-search`): an older one leaves it out. */
export function useDamagedStockList({ shopId, search }: { shopId?: string; search?: string }) {
  const params = { shop_id: shopId, search };
  return usePagedList<DamagedStock>({
    queryKey: [...damageKeys.list(params), 'pages'],
    path: '/damaged-stock',
    params,
    sizeParam: 'take',
    map: toDamage,
    rowId: (report) => report.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One report as it is now. */
export const readDamagedStock = async (id: string): Promise<DamagedStock> => toDamage(unwrapData((await api.get(`/damaged-stock/${id}`)).data));

export function useDamagedStock(id: string) {
  return useQuery({ queryKey: damageKeys.detail(id), queryFn: () => readDamagedStock(id), enabled: !!id, subscribed: useInFront(damageKeys.detail(id)) });
}

/** Saves a draft; the key makes a retry return the report it already made. */
export const postDamagedStock = async (body: DamageBody, key: string): Promise<DamagedStock> => toDamage(unwrapData((await api.post('/damaged-stock', body, { headers: idempotencyHeaders(key) })).data));

/** Takes the goods out of stock, for hooks/use-step. The server asks "Confirm it’s you", and the request client sees to that. */
export const writeOffDamagedStock = (id: string, headers: Record<string, string>) => api.post(`/damaged-stock/${id}/post`, undefined, { headers });

/** After a report was made or posted: the lists, the stock and the figures of Home. The page of the report reads itself. */
export function useRefreshDamagedStock(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [damageKeys.lists(), productKeys.all, dashboardKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

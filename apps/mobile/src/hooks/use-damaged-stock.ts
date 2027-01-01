import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { fetchPage, num } from '@/lib/fetch-page';
import { dashboardKeys, productKeys } from '@/lib/query-keys';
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
  reason: string;
  remarks?: string | null;
  postedAt?: string | null;
  shop?: ShopRef | null;
  product?: ProductRef | null;
};

export const damageKeys = {
  all: ['damaged-stock'] as const,
  list: (filters: Record<string, unknown>) => [...damageKeys.all, 'list', filters] as const,
  detail: (id: string) => [...damageKeys.all, 'detail', id] as const,
};

function toDamage(r: Record<string, unknown>): DamagedStock {
  return {
    id: String(r.id ?? ''),
    damageNumber: String(r.damageNumber ?? ''),
    damageDate: String(r.damageDate ?? ''),
    status: String(r.status ?? 'DRAFT'),
    shopId: String(r.shopId ?? ''),
    productId: String(r.productId ?? ''),
    damagedQuantity: num(r.damagedQuantity),
    reason: String(r.reason ?? ''),
    remarks: (r.remarks as string) ?? null,
    postedAt: (r.postedAt as string) ?? null,
    shop: (r.shop as ShopRef) ?? null,
    product: (r.product as ProductRef) ?? null,
  };
}

export function useDamagedStockInfinite(filters: { shopId?: string } = {}) {
  return useInfiniteQuery({
    queryKey: [...damageKeys.list(filters), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/damaged-stock', { shop_id: filters.shopId }, pageParam, toDamage),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useDamagedStock(id: string) {
  return useQuery({
    queryKey: damageKeys.detail(id),
    queryFn: async () => toDamage(unwrapData<Record<string, unknown>>((await api.get(`/damaged-stock/${id}`)).data)),
    enabled: !!id,
  });
}

export type CreateDamagePayload = {
  damageDate: string;
  shopId: string;
  productId: string;
  damagedQuantity: number;
  /** Mobile 3.4: the serials damaged (a serial-numbered product). */
  serialNumbers?: string[];
  reason: string;
  remarks?: string;
};

export function useCreateDamagedStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: CreateDamagePayload }) =>
      toDamage(unwrapData<Record<string, unknown>>((await api.post('/damaged-stock', body, { headers: idempotencyHeaders(key) })).data)),
    onSuccess: () => qc.invalidateQueries({ queryKey: damageKeys.all }),
  });
}

export function usePostDamagedStock() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      toDamage(unwrapData<Record<string, unknown>>((await api.post(`/damaged-stock/${id}/post`)).data)),
    // Also after a failure: a lost answer does not mean nothing was posted.
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: damageKeys.all });
      void qc.invalidateQueries({ queryKey: productKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

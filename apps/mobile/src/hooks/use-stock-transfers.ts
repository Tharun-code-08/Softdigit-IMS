import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { fetchPage, num } from '@/lib/fetch-page';
import { dashboardKeys, productKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

type ShopRef = { id: string; shopName: string; shopNumber?: string };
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
  itemCount?: number;
  postedAt?: string | null;
  items: Array<{ id: string; productId: string; quantity: number; uom: string; product?: ProductRef | null }>;
};

export const transferKeys = {
  all: ['stock-transfers'] as const,
  list: (filters: Record<string, unknown>) => [...transferKeys.all, 'list', filters] as const,
  detail: (id: string) => [...transferKeys.all, 'detail', id] as const,
};

function toTransfer(r: Record<string, unknown>): StockTransfer {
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
    itemCount: r.itemCount != null ? num(r.itemCount) : undefined,
    postedAt: (r.postedAt as string) ?? null,
    items: Array.isArray(r.items)
      ? (r.items as Record<string, unknown>[]).map((item) => ({
          id: String(item.id ?? ''),
          productId: String(item.productId ?? ''),
          quantity: num(item.quantity),
          uom: String(item.uom ?? ''),
          product: (item.product as ProductRef) ?? null,
        }))
      : [],
  };
}

export function useStockTransfersInfinite(filters: { status?: string } = {}) {
  return useInfiniteQuery({
    queryKey: [...transferKeys.list(filters), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: ({ pageParam }) => fetchPage('/stock-transfers', { status: filters.status }, pageParam, toTransfer),
    getNextPageParam: (last) => last.nextCursor,
  });
}

export function useStockTransfer(id: string) {
  return useQuery({
    queryKey: transferKeys.detail(id),
    queryFn: async () => toTransfer(unwrapData<Record<string, unknown>>((await api.get(`/stock-transfers/${id}`)).data)),
    enabled: !!id,
  });
}

export type CreateTransferPayload = {
  fromShopId: string;
  toShopId: string;
  fromStorageLocationId?: string;
  toStorageLocationId?: string;
  transferDate: string;
  notes?: string;
  items: Array<{ productId: string; quantity: number; uom: string; serialNumbers?: string[] }>;
};

export function useCreateStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ idempotencyKey, ...payload }: CreateTransferPayload & { idempotencyKey: string }) => {
      const res = await api.post(
        '/stock-transfers',
        { ...payload, idempotencyKey },
        { headers: idempotencyHeaders(idempotencyKey) },
      );
      return toTransfer(unwrapData<Record<string, unknown>>(res.data));
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: transferKeys.all }),
  });
}

export function usePostStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) =>
      toTransfer(unwrapData<Record<string, unknown>>((await api.post(`/stock-transfers/${id}/post`)).data)),
    // Also after a failure: a lost answer does not mean nothing was posted.
    onSettled: () => {
      // Posting moves stock between shops: product and dashboard figures change too.
      void qc.invalidateQueries({ queryKey: transferKeys.all });
      void qc.invalidateQueries({ queryKey: productKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

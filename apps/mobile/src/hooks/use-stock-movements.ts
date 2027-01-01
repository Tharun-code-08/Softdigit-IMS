import { useInfiniteQuery, useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { dashboardKeys, productKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

const PAGE_SIZE = 30;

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

export const transferKeys = {
  all: ['stock-transfers'] as const,
  list: (filters: Record<string, unknown>) => [...transferKeys.all, 'list', filters] as const,
  detail: (id: string) => [...transferKeys.all, 'detail', id] as const,
};
export const damageKeys = {
  all: ['damaged-stock'] as const,
  list: (filters: Record<string, unknown>) => [...damageKeys.all, 'list', filters] as const,
  detail: (id: string) => [...damageKeys.all, 'detail', id] as const,
};

const num = (value: unknown): number => {
  const n = Number(value ?? 0);
  return Number.isFinite(n) ? n : 0;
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

type CursorMeta = { nextCursor?: string | null; hasMore?: boolean };

async function fetchPage<T>(
  path: string,
  params: Record<string, string | undefined>,
  cursor: string | undefined,
  map: (row: Record<string, unknown>) => T,
) {
  const query: Record<string, string | number> = { take: PAGE_SIZE };
  for (const [key, value] of Object.entries(params)) if (value) query[key] = value;
  if (cursor) query.cursor = cursor;
  const res = await api.get(path, { params: query });
  const rows = unwrapData<unknown>(res.data);
  const meta = (res.data as { meta?: CursorMeta } | undefined)?.meta;
  return {
    items: Array.isArray(rows) ? rows.map((row) => map(row as Record<string, unknown>)) : [],
    nextCursor: meta?.hasMore ? (meta.nextCursor ?? undefined) : undefined,
  };
}

// ---------- stock transfers ----------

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

// ---------- damaged stock ----------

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

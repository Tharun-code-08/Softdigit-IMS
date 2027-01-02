import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';

export type StockTransferStatus = 'DRAFT' | 'POSTED';

export type StockTransferLine = {
  productId: string;
  quantity: number;
  uom: string;
  /** B3.7d: a serialised product's serials (serials module). */
  serialNumbers?: string[];
};

export type StockTransfer = {
  id: string;
  transferNumber: string;
  transferDate: string;
  fromShopId: string;
  toShopId: string;
  fromStorageLocationId?: string | null;
  toStorageLocationId?: string | null;
  status: StockTransferStatus;
  notes?: string | null;
  postedAt?: string | null;
  itemCount?: number;
  fromShop?: { id: string; shopName: string; shopNumber: string };
  toShop?: { id: string; shopName: string; shopNumber: string };
};

export type CreateStockTransferPayload = {
  fromShopId: string;
  toShopId: string;
  fromStorageLocationId?: string;
  toStorageLocationId?: string;
  transferDate: string;
  notes?: string;
  items: StockTransferLine[];
  /** Same key on a retry replays the first create instead of making a second transfer. */
  idempotencyKey?: string;
};

/** A transfer to post; the key (sent as X-Idempotency-Key) makes a retried post return the posted transfer. */
export type PostStockTransferInput = string | { id: string; idempotencyKey?: string; lines?: { itemId: string; serialNumbers: string[] }[] };

const keys = {
  all: ['stock-transfers'] as const,
  lists: () => [...keys.all, 'list'] as const,
};

export function useStockTransfers() {
  return useQuery({
    queryKey: keys.lists(),
    queryFn: async () => {
      return fetchAllCursorPages<StockTransfer>('/stock-transfers', { take: 100 });
    },
  });
}

export function useCreateStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateStockTransferPayload) => {
      const res = await api.post('/stock-transfers', payload);
      return res.data.data as StockTransfer;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
    },
  });
}

/** Edits a draft transfer; lines sent replace the old ones whole. */
export type UpdateStockTransferPayload = { id: string } & Partial<Omit<CreateStockTransferPayload, 'idempotencyKey' | 'fromStorageLocationId' | 'toStorageLocationId'>> & {
  /** null clears it (the plant's default location). */
  fromStorageLocationId?: string | null;
  toStorageLocationId?: string | null;
};

export function useUpdateStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateStockTransferPayload) => {
      const res = await api.patch(`/stock-transfers/${id}`, payload);
      return res.data.data as StockTransfer;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
    },
  });
}

/** Deletes a draft transfer (a posted one has moved stock and stays). */
export function useDeleteStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.delete(`/stock-transfers/${id}`);
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
    },
  });
}

export function usePostStockTransfer() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: PostStockTransferInput) => {
      const { id, idempotencyKey, lines } = typeof input === 'string' ? { id: input, idempotencyKey: undefined, lines: undefined } : input;
      const res = await api.post(
        `/stock-transfers/${id}/post`,
        lines?.length ? { lines } : undefined,
        idempotencyKey ? { headers: { 'x-idempotency-key': idempotencyKey } } : undefined,
      );
      return res.data.data as StockTransfer;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: keys.lists() });
      qc.invalidateQueries({ queryKey: ['products'] });
      qc.invalidateQueries({ queryKey: ['warehouse-inventory'] });
    },
  });
}

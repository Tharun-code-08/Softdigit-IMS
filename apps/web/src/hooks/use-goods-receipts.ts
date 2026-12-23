import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { fetchAllCursorPages } from '@/lib/fetch-cursor-pages';
import { dashboardKeys } from '@/hooks/use-dashboard';
import { removeIn, useOptimisticMutation } from '@/lib/optimistic';

export type GoodsReceiptStatus = 'DRAFT' | 'POSTED';

export type GoodsReceiptItem = {
  id: string;
  productId: string;
  quantity: number;
  uom: string;
  purchaseRate: number;
  lineValue: number;
  /** B3.1b: the unit the line was entered in, when not the stock unit (quantity, uom and rate are then the stock unit's). */
  entryUom?: string | null;
  entryFactor?: number | string | null;
  entryQuantity?: number | string | null;
  entryRate?: number | string | null;
  batchNumber?: string | null;
  serialNumber?: string | null;
  /** B3.7a: one serial per unit of a serialised product. */
  serialNumbers?: string[];
  expiryDate?: string | null;
  storageLocationId?: string | null;
  product?: {
    description: string;
    productCode: string;
    isSerialised?: boolean;
  } | null;
};

export type GoodsReceipt = {
  customFields?: Record<string, unknown> | null;
  /** Apps plan S14: bills raised on this receipt (from GET /goods-receipts/:id; void ones left out). */
  supplierBills?: { id: string; billNumber: string; billDate: string; status: string; totalValue: string | number }[];
  id: string;
  grNumber: string;
  grDate: string;
  shopId: string;
  supplierName: string;
  purchaseOrderId?: string;
  /** Its purchase order: the number, and a one-time supplier's own details (the receipt is to the One Time Supplier). */
  purchaseOrder?: { poNumber: string; oneTimeSupplierName?: string | null; oneTimeSupplierPhone?: string | null; oneTimeSupplierEmail?: string | null } | null;
  receiptType?: 'FULL' | 'PARTIAL';
  receiptSource?: 'PURCHASE_ORDER' | 'OUTSIDE';
  inwardShift?: 'DAY_SHIFT' | 'NIGHT_SHIFT' | null;
  supplierRef: string;
  remarks: string;
  status: GoodsReceiptStatus;
  items: GoodsReceiptItem[];
  totalValue: number;
  createdAt: string;
};

export type GoodsReceiptFilters = {
  /** JSON filter on searchable custom fields. */
  customFieldFilter?: string;
  page?: number;
  limit?: number;
  search?: string;
  status?: GoodsReceiptStatus;
  shopId?: string;
};

export type CreateGoodsReceiptPayload = Omit<
  GoodsReceipt,
  'id' | 'grNumber' | 'createdAt' | 'totalValue' | 'status' | 'items' | 'supplierRef' | 'remarks'
> & {
  items: Omit<GoodsReceiptItem, 'id' | 'lineValue' | 'product'>[];
  supplierRef?: string;
  remarks?: string;
  /** Same key for a retried submission, so a timeout retry replays the first create instead of making a second receipt. */
  idempotencyKey?: string;
};

export type UpdateGoodsReceiptPayload = Partial<Omit<CreateGoodsReceiptPayload, 'idempotencyKey'>>;

/** A receipt to post; the key (sent as X-Idempotency-Key) makes a retried post return the posted receipt. */
export type PostGoodsReceiptInput = string | { id: string; idempotencyKey?: string };

export const grKeys = {
  all: ['goods-receipts'] as const,
  lists: () => [...grKeys.all, 'list'] as const,
  list: (filters: GoodsReceiptFilters) => [...grKeys.lists(), filters] as const,
  details: () => [...grKeys.all, 'detail'] as const,
  detail: (id: string) => [...grKeys.details(), id] as const,
};

export function useGoodsReceipts(filters: GoodsReceiptFilters = {}) {
  return useQuery({
    queryKey: grKeys.list(filters),
    queryFn: async () => {
      // The API pages by cursor and has no text search, so load every page for
      // these filters, then search and paginate here with real totals.
      const rows = await fetchAllCursorPages<GoodsReceipt>(
        '/goods-receipts',
        { take: 100, status: filters.status, shop_id: filters.shopId, cf: filters.customFieldFilter },
        10,
      );
      const all = rows.map((gr) => {
        const safeItems = Array.isArray(gr.items) ? gr.items : [];
        const computedTotal = safeItems.reduce((sum, line) => {
          const lineValue = Number(line?.lineValue ?? 0);
          return sum + (Number.isFinite(lineValue) ? lineValue : 0);
        }, 0);
        return {
          ...gr,
          items: safeItems,
          totalValue: Number(gr.totalValue ?? computedTotal),
        };
      });
      const term = filters.search?.trim().toLowerCase();
      const matched = term
        ? all.filter((gr) =>
            [gr.grNumber, gr.supplierName, gr.supplierRef, gr.purchaseOrder?.oneTimeSupplierName].some((v) =>
              String(v ?? '').toLowerCase().includes(term),
            ),
          )
        : all;
      const limit = filters.limit ?? 10;
      const totalPages = Math.max(1, Math.ceil(matched.length / limit));
      const page = Math.min(Math.max(filters.page ?? 1, 1), totalPages);
      const items = matched.slice((page - 1) * limit, page * limit);
      return {
        items,
        meta: {
          total: matched.length,
          page,
          limit,
          totalPages,
          hasMore: page < totalPages,
          nextCursor: null,
        },
      };
    },
  });
}

export function useGoodsReceipt(id: string) {
  return useQuery({
    queryKey: grKeys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/goods-receipts/${id}`);
      return res.data.data as GoodsReceipt;
    },
    enabled: !!id,
  });
}

export function useCreateGoodsReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (payload: CreateGoodsReceiptPayload) => {
      const res = await api.post('/goods-receipts', payload);
      return res.data.data as GoodsReceipt;
    },
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: grKeys.lists() });
    },
  });
}

export function useUpdateGoodsReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, ...payload }: UpdateGoodsReceiptPayload & { id: string }) => {
      const res = await api.patch(`/goods-receipts/${id}`, payload);
      return res.data.data as GoodsReceipt;
    },
    onSuccess: (_data, variables) => {
      qc.invalidateQueries({ queryKey: grKeys.lists() });
      qc.invalidateQueries({ queryKey: grKeys.detail(variables.id) });
    },
  });
}

export function usePostGoodsReceipt() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: PostGoodsReceiptInput) => {
      const { id, idempotencyKey } = typeof input === 'string' ? { id: input, idempotencyKey: undefined } : input;
      const res = await api.post(
        `/goods-receipts/${id}/post`,
        undefined,
        idempotencyKey ? { headers: { 'x-idempotency-key': idempotencyKey } } : undefined,
      );
      return res.data.data as GoodsReceipt;
    },
    onSuccess: async (_data, input) => {
      const id = typeof input === 'string' ? input : input.id;
      await Promise.all([
        qc.invalidateQueries({ queryKey: grKeys.lists() }),
        qc.invalidateQueries({ queryKey: grKeys.detail(id) }),
        qc.invalidateQueries({ queryKey: ['products'] }),
        qc.invalidateQueries({ queryKey: ['purchase-orders'] }),
        qc.invalidateQueries({ queryKey: dashboardKeys.all }),
        qc.invalidateQueries({ queryKey: ['alerts'] }),
      ]);
    },
  });
}

export function useDeleteGoodsReceipt() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => {
      const res = await api.delete(`/goods-receipts/${id}`);
      return res.data.data;
    },
    optimistic: (id) => removeIn(grKeys.lists(), id),
    onSuccess: () => {
      qc.invalidateQueries({ queryKey: grKeys.lists() });
    },
  });
}

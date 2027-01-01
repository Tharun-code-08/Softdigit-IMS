import { useQuery, useMutation, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { usePagedList } from '@/hooks/use-paged-list';
import { unwrapData } from '@/lib/envelope';
import { poKeys, dashboardKeys, alertKeys } from '@/lib/query-keys';
import { PAGE_SIZE, QUERY_STALE_TIME } from '@/lib/constants';
import type { PurchaseOrderCreateBody } from '@/lib/po-form';

export type PurchaseOrderItem = {
  id: string;
  productId: string;
  lineDescription: string | null;
  lineCategory: string | null;
  currentStock: number;
  minStock: number;
  suggestedQty: number;
  orderQty: number;
  rate: number;
  lineValue: number;
  product?: { id: string; productCode: string; description: string; uom?: string };
};

export type ReceiptProgress = {
  productId: string;
  productCode?: string;
  orderedQty: number;
  receivedQty: number;
  remainingQty: number;
};

export type PurchaseOrder = {
  id: string;
  poNumber: string;
  poDate: string;
  shopId: string;
  supplier: string;
  /** A one-time supplier's own details (the order is booked to the One Time Supplier record). */
  oneTimeSupplierName: string | null;
  oneTimeSupplierPhone: string | null;
  oneTimeSupplierEmail: string | null;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  lifecycleStatus: string;
  remarks: string | null;
  currency: string;
  totalValue: number | null;
  createdAt: string;
  updatedAt: string;
  createdById?: string | null;
  updatedById?: string | null;
  shop?: { id: string; shopName: string; shopNumber?: string };
  items: PurchaseOrderItem[];
  receiptProgress?: ReceiptProgress[];
};

export type POFilters = {
  page?: number;
  limit?: number;
  search?: string;
  shopId?: string;
  status?: string;
};

export type POListResult = {
  items: PurchaseOrder[];
  meta: { total: number; page: number; limit: number; totalPages: number };
};

function normalizePO(raw: unknown): PurchaseOrder {
  const p = raw as Record<string, unknown>;
  return {
    id: String(p.id ?? ''),
    poNumber: String(p.poNumber ?? ''),
    poDate: String(p.poDate ?? ''),
    shopId: String(p.shopId ?? ''),
    supplier: String(p.supplier ?? ''),
    oneTimeSupplierName: (p.oneTimeSupplierName as string) ?? null,
    oneTimeSupplierPhone: (p.oneTimeSupplierPhone as string) ?? null,
    oneTimeSupplierEmail: (p.oneTimeSupplierEmail as string) ?? null,
    status: (p.status as PurchaseOrder['status']) ?? 'DRAFT',
    lifecycleStatus: String(p.lifecycleStatus ?? p.status ?? ''),
    remarks: (p.remarks as string) ?? null,
    currency: String(p.currency ?? 'INR'),
    totalValue: p.totalValue != null ? Number(p.totalValue) : null,
    createdAt: String(p.createdAt ?? ''),
    updatedAt: String(p.updatedAt ?? ''),
    createdById: (p.createdById as string) ?? null,
    updatedById: (p.updatedById as string) ?? null,
    shop: p.shop as PurchaseOrder['shop'],
    items: Array.isArray(p.items) ? (p.items as PurchaseOrderItem[]) : [],
    receiptProgress: Array.isArray(p.receiptProgress) ? (p.receiptProgress as ReceiptProgress[]) : [],
  };
}

function normalizePOList(payload: unknown, filters: POFilters): POListResult {
  const envelope = unwrapData<Record<string, unknown>>(payload);
  const rows = Array.isArray(envelope)
    ? envelope
    : Array.isArray((envelope as any)?.items)
      ? (envelope as any).items
      : [];
  const items = (rows as unknown[]).map(normalizePO);
  // Paging sits beside the rows, so it is read from the whole answer.
  const meta = (payload as any)?.meta ?? (envelope as any)?.meta;
  const limit = Math.max(1, meta?.limit ?? filters.limit ?? PAGE_SIZE);
  const total = meta?.total ?? items.length;
  const page = meta?.page ?? filters.page ?? 1;
  return {
    items,
    meta: {
      total,
      page,
      limit,
      totalPages: meta?.totalPages ?? Math.max(1, Math.ceil(total / limit)),
    },
  };
}

export function usePurchaseOrders(filters: POFilters = {}) {
  return useQuery({
    queryKey: poKeys.list(filters),
    queryFn: async () => {
      const params: Record<string, string | number> = {};
      if (filters.page) params.page = filters.page;
      params.limit = filters.limit ?? PAGE_SIZE;
      if (filters.search) params.search = filters.search;
      if (filters.shopId) params.shop_id = filters.shopId;
      if (filters.status) params.status = filters.status;
      const res = await api.get('/purchase-orders', { params });
      return normalizePOList(res.data, filters);
    },
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** The purchase order list, page by page to the end. */
export function usePurchaseOrderList(filters: Omit<POFilters, 'page'> = {}) {
  return usePagedList({
    queryKey: [...poKeys.list(filters), 'pages'],
    path: '/purchase-orders',
    params: { search: filters.search, shop_id: filters.shopId, status: filters.status },
    pageSize: filters.limit ?? PAGE_SIZE,
    map: normalizePO,
    rowId: (po) => po.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

export function usePurchaseOrder(id: string) {
  return useQuery({
    queryKey: poKeys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/purchase-orders/${id}`);
      return normalizePO(unwrapData(res.data));
    },
    enabled: !!id,
  });
}

export function useConfirmPO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/purchase-orders/${id}/confirm`);
      return normalizePO(unwrapData(res.data));
    },
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: poKeys.lists() });
      qc.invalidateQueries({ queryKey: poKeys.detail(id) });
      qc.invalidateQueries({ queryKey: dashboardKeys.all });
      qc.invalidateQueries({ queryKey: alertKeys.all });
    },
  });
}

export function useCancelPO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/purchase-orders/${id}/cancel`);
      return normalizePO(unwrapData(res.data));
    },
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: poKeys.lists() });
      qc.invalidateQueries({ queryKey: poKeys.detail(id) });
      qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

export type { PurchaseOrderCreateBody as PurchaseOrderBody } from '@/lib/po-form';

/** Mobile 3.3: saves a draft purchase order; the key makes a retry return the order it already made. */
export function useCreatePO() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: PurchaseOrderCreateBody }) =>
      normalizePO(unwrapData((await api.post('/purchase-orders', body, { headers: { 'x-idempotency-key': key } })).data)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: poKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

/** Emails the purchase order to the supplier (with its PDF). The answer says whether it went or is queued. */
export function useSendPO() {
  return useMutation({
    mutationFn: async (id: string) => unwrapData<{ sent?: boolean; queued?: boolean; to?: string }>((await api.post(`/purchase-orders/${id}/send`)).data),
  });
}

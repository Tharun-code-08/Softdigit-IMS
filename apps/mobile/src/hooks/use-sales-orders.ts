import { useMutation, useQuery, useQueryClient, useInfiniteQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { soKeys, dashboardKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME } from '@/lib/constants';

export type SalesOrderStatus = 'DRAFT' | 'CONFIRMED' | 'FULFILLED' | 'CLOSED' | 'CANCELLED';

export type SalesOrderItem = {
  id: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  lineValue: number;
  /** Delivered so far (posted delivery notes). */
  shippedQty?: number;
  uom?: string;
  product?: { id: string; productCode: string; description: string; isSerialised?: boolean };
};

export type SalesOrder = {
  id: string;
  soNumber: string;
  orderDate: string;
  expectedDate: string | null;
  status: SalesOrderStatus;
  totalValue: number | null;
  remarks: string | null;
  shopId: string;
  customerId: string | null;
  customer?: { id: string; customerCode: string; customerName: string };
  shop?: { id: string; shopName: string; shopNumber?: string };
  items: SalesOrderItem[];
  /** Detail only (mobile 3.2): the order's invoices and delivery notes. */
  invoices?: { id: string; invoiceNumber: string; status: string }[];
  deliveryNotes?: { id: string; dnNumber: string; status: string }[];
};

export type SOFilters = {
  shopId?: string;
  status?: SalesOrderStatus;
  take?: number;
};

function normalizeItem(raw: unknown): SalesOrderItem {
  const i = raw as Record<string, unknown>;
  const quantity = Number(i.quantity ?? 0);
  const unitPrice = Number(i.unitPrice ?? 0);
  return {
    id: String(i.id ?? ''),
    productId: String(i.productId ?? ''),
    quantity,
    unitPrice,
    lineValue: i.lineValue != null ? Number(i.lineValue) : quantity * unitPrice,
    shippedQty: i.shippedQty != null ? Number(i.shippedQty) : undefined,
    uom: (i.uom as string) ?? undefined,
    product: i.product as SalesOrderItem['product'],
  };
}

export function normalizeSalesOrder(raw: unknown): SalesOrder {
  const s = raw as Record<string, unknown>;
  return {
    id: String(s.id ?? ''),
    soNumber: String(s.soNumber ?? ''),
    orderDate: String(s.orderDate ?? ''),
    expectedDate: (s.expectedDate as string) ?? null,
    status: (s.status as SalesOrderStatus) ?? 'DRAFT',
    totalValue: s.totalValue != null ? Number(s.totalValue) : null,
    remarks: (s.remarks as string) ?? null,
    shopId: String(s.shopId ?? ''),
    customerId: (s.customerId as string) ?? null,
    customer: s.customer as SalesOrder['customer'],
    shop: s.shop as SalesOrder['shop'],
    items: Array.isArray(s.items) ? (s.items as unknown[]).map(normalizeItem) : [],
    invoices: Array.isArray(s.invoices) ? (s.invoices as SalesOrder['invoices']) : undefined,
    deliveryNotes: Array.isArray(s.deliveryNotes) ? (s.deliveryNotes as SalesOrder['deliveryNotes']) : undefined,
  };
}

function extractRows(payload: unknown): SalesOrder[] {
  const data = unwrapData<unknown>(payload);
  if (Array.isArray(data)) return (data as unknown[]).map(normalizeSalesOrder);
  if (data && typeof data === 'object') {
    const src = data as { data?: unknown; items?: unknown[] };
    if (Array.isArray(src.data)) return (src.data as unknown[]).map(normalizeSalesOrder);
    if (Array.isArray(src.items)) return (src.items as unknown[]).map(normalizeSalesOrder);
  }
  return [];
}

export function useSalesOrders(filters: SOFilters = {}, enabled = true) {
  return useQuery({
    enabled,
    queryKey: soKeys.list(filters),
    queryFn: async () => {
      const params: Record<string, string | number> = { take: filters.take ?? 100 };
      if (filters.shopId) params.shop_id = filters.shopId;
      if (filters.status) params.status = filters.status;
      const res = await api.get('/sales-orders', { params });
      return extractRows(res.data);
    },
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** Paged sales order list: each page follows the previous page's cursor. */
export function useSalesOrdersInfinite(filters: SOFilters = {}) {
  return useInfiniteQuery({
    queryKey: [...soKeys.list(filters), 'infinite'],
    initialPageParam: undefined as string | undefined,
    queryFn: async ({ pageParam }) => {
      const params: Record<string, string | number> = { take: filters.take ?? 30 };
      if (filters.shopId) params.shop_id = filters.shopId;
      if (filters.status) params.status = filters.status;
      if (pageParam) params.cursor = pageParam;
      const res = await api.get('/sales-orders', { params });
      const meta = (res.data as { meta?: { nextCursor?: string | null; hasMore?: boolean } } | undefined)?.meta;
      return { items: extractRows(res.data), nextCursor: meta?.hasMore ? (meta.nextCursor ?? undefined) : undefined };
    },
    getNextPageParam: (last) => last.nextCursor,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

export function useSalesOrder(id: string) {
  return useQuery({
    queryKey: soKeys.detail(id),
    queryFn: async () => {
      const res = await api.get(`/sales-orders/${id}`);
      return normalizeSalesOrder(unwrapData(res.data));
    },
    enabled: !!id,
  });
}

export function useConfirmSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      const res = await api.post(`/sales-orders/${id}/confirm`);
      return normalizeSalesOrder(unwrapData(res.data));
    },
    onSuccess: (_data, id) => {
      qc.invalidateQueries({ queryKey: soKeys.lists() });
      qc.invalidateQueries({ queryKey: soKeys.detail(id) });
      qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

/** Ships what is left of every line. `lines` carries the serial numbers of serial-numbered goods. */
export function useFulfillSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, lines }: { id: string; lines: { itemId: string; serialNumbers: string[] }[] }) => {
      const res = await api.post(`/sales-orders/${id}/fulfill`, lines.length ? { lines } : undefined);
      return normalizeSalesOrder(unwrapData(res.data));
    },
    // Also after a refusal: lines are shipped one by one, so some may have gone.
    onSettled: (_data, _error, { id }) => {
      qc.invalidateQueries({ queryKey: soKeys.lists() });
      qc.invalidateQueries({ queryKey: soKeys.detail(id) });
      qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

export type OrderBody = { shopId: string; customerId: string; orderDate: string; items: { productId: string; quantity: number; unitPrice: number; uom?: string; discountAmount?: number }[] };

/** Mobile 3.2: saves a draft order; the key makes a retry return the order it already made. */
export function useCreateSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: OrderBody }) =>
      normalizeSalesOrder(unwrapData((await api.post('/sales-orders', body, { headers: { 'x-idempotency-key': key } })).data)),
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: soKeys.all });
      void qc.invalidateQueries({ queryKey: dashboardKeys.all });
    },
  });
}

/** A confirmed order is cancelled; a draft is deleted (the server's rule). */
export function useEndSalesOrder() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, draft }: { id: string; draft: boolean }) => (draft ? api.delete(`/sales-orders/${id}`) : api.post(`/sales-orders/${id}/cancel`)),
    onSuccess: () => void qc.invalidateQueries({ queryKey: soKeys.all }),
  });
}

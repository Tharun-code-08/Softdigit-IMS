import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import type { StoredFields } from '@/lib/company-fields';
import { savedParts, type OrderPatch, type SavedLine } from '@/lib/documents/edit-draft';
import type { OrderBody } from '@/lib/documents/order-form';
import { unwrapData } from '@/lib/envelope';
import { soKeys, dashboardKeys, MONEY_FIGURES, productKeys, reportKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { idempotencyHeaders } from '@/lib/save-once';

export type SalesOrderStatus = 'DRAFT' | 'CONFIRMED' | 'FULFILLED' | 'CLOSED' | 'CANCELLED';

export type SalesOrderItem = {
  id: string;
  productId: string;
  quantity: number;
  unitPrice: number;
  lineValue: number;
  /** Delivered so far (posted delivery notes). */
  shippedQty?: number;
  /** The units that have left. */
  serialNumbers?: string[];
  uom?: string;
  product?: { id: string; productCode: string; description: string; isSerialised?: boolean };
} & Pick<SavedLine, 'entry' | 'discountAmount' | 'isFree' | 'taxes'>;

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
  updatedAt?: string;
  /** Detail only: the company's own fields. */
  customFields?: StoredFields;
  /** Detail only (mobile 3.2): the order's invoices and delivery notes. */
  invoices?: { id: string; invoiceNumber: string; status: string }[];
  deliveryNotes?: { id: string; dnNumber: string; status: string }[];
};

/** What the server makes of an order before it is saved, or of a draft with its changes. */
export type OrderPreview = { lines: ServerLine[]; totals: ServerTotals; placeOfSupply: string | null; pricesIncludeTax: boolean };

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
    serialNumbers: Array.isArray(i.serialNumbers) ? (i.serialNumbers as string[]) : undefined,
    uom: (i.uom as string) ?? undefined,
    product: i.product as SalesOrderItem['product'],
    ...savedParts(i),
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
    updatedAt: (s.updatedAt as string) ?? undefined,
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

/** The list of sales orders, page by page. `search` only for a server that knows it (`document-search`): an older one refuses it. */
export function useSalesOrderList({ shopId, status, search }: { shopId?: string; status?: SalesOrderStatus; search?: string }) {
  const params = { shop_id: shopId, status, search };
  return usePagedList<SalesOrder>({
    queryKey: [...soKeys.list(params), 'pages'],
    path: '/sales-orders',
    params,
    sizeParam: 'take',
    map: normalizeSalesOrder,
    rowId: (order) => order.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One order as it is now. */
export async function readSalesOrder(id: string): Promise<SalesOrder> {
  const raw = unwrapData<Record<string, unknown>>((await api.get(`/sales-orders/${id}`)).data);
  return { ...normalizeSalesOrder(raw), customFields: (raw.customFields as StoredFields) ?? null };
}

/** `isAnew`: read from the server when the page opens, whatever the phone has of it: for a form that changes it. */
export function useSalesOrder(id: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  return useQuery({
    queryKey: soKeys.detail(id),
    queryFn: () => readSalesOrder(id),
    enabled: !!id,
    subscribed: useInFront(soKeys.detail(id)) || isAnew,
    ...(isAnew ? { refetchOnMount: 'always' as const } : {}),
  });
}

/** Saves a draft order; the key makes a retry return the order it already made. */
export const postSalesOrder = async (body: OrderBody, key: string): Promise<SalesOrder> => normalizeSalesOrder(unwrapData((await api.post('/sales-orders', body, { headers: idempotencyHeaders(key) })).data));

type Headers = Record<string, string>;
/** Changes a draft. The headers name the version that was changed (`unmodifiedSince`, lib/kit/edit-rules). */
export const patchSalesOrder = (id: string, body: OrderPatch, headers: Headers) => api.patch(`/sales-orders/${id}`, body, { headers });

/** The steps on an order, for hooks/use-step. */
export const confirmSalesOrder = (id: string, headers: Headers) => api.post(`/sales-orders/${id}/confirm`, undefined, { headers });
/** A confirmed one. A draft is deleted (the server's rule). */
export const cancelSalesOrder = (id: string, headers: Headers) => api.post(`/sales-orders/${id}/cancel`, undefined, { headers });
/** One of which a part has shipped: the rest stays. */
export const closeSalesOrderShort = (id: string, headers: Headers) => api.post(`/sales-orders/${id}/close`, undefined, { headers });
export const deleteSalesOrder = (id: string, headers: Headers) => api.delete(`/sales-orders/${id}`, { headers });
/** Ships what is left of every line. `lines` carries the serial numbers of serial-numbered goods. */
export const fulfilSalesOrder = (id: string, lines: { itemId: string; serialNumbers: string[] }[], headers: Headers) => api.post(`/sales-orders/${id}/fulfill`, lines.length ? { lines } : undefined, { headers });

/** After an order was made or has changed: the lists, the figures of Home, the stock with its reports, and the books, which take the cost of what was sold. The page of the order reads itself. */
export function useRefreshSalesOrders(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [soKeys.lists(), dashboardKeys.all, productKeys.all, reportKeys.all, ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { purchaseOrderCreate, purchaseOrderList, purchaseOrderOne, type PurchaseOrderAnswer } from '@/contracts/purchase-order';
import { useInFront } from '@/hooks/use-in-front';
import { mrKeys } from '@/hooks/use-material-requests';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
import { QUERY_STALE_TIME } from '@/lib/constants';
import type { PurchaseOrderPatch, SavedOrderLine } from '@/lib/documents/purchase-order-edit';
import { unwrapData } from '@/lib/envelope';
import type { PurchaseOrderCreateBody } from '@/lib/po-form';
import type { OrderFilter } from '@/lib/purchase-order-list';
import { alertKeys, dashboardKeys, poKeys, quoteRequestKeys, reportKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import { workCopy } from '@/lib/work-copy-store';

export type PurchaseOrderItem = SavedOrderLine & { lineValue: number };
/** What somebody was shown of products that are ordered because they are low (lib/order-seed). */
type LowStockSeen = { lowStockSeen?: { productId: string; quantity: number }[] };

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
  /** The supplier's record. Null on an older order that only holds the name. */
  supplierId: string | null;
  /** A one-time supplier's own details (the order is booked to the One Time Supplier record). */
  oneTimeSupplierName: string | null;
  oneTimeSupplierPhone: string | null;
  oneTimeSupplierEmail: string | null;
  /** The quote request or the contract it was made from. */
  rfqId: string | null;
  contractId: string | null;
  status: 'DRAFT' | 'CONFIRMED' | 'CANCELLED';
  lifecycleStatus: string;
  remarks: string | null;
  customFields: Record<string, unknown> | null;
  currency: string;
  totalValue: number | null;
  createdAt: string;
  updatedAt: string;
  shop?: { id: string; shopName: string; shopNumber?: string };
  items: PurchaseOrderItem[];
  receiptProgress?: ReceiptProgress[];
};

function normalizePO(raw: unknown): PurchaseOrder {
  const p = raw as PurchaseOrderAnswer;
  return {
    id: String(p.id ?? ''),
    poNumber: String(p.poNumber ?? ''),
    poDate: String(p.poDate ?? ''),
    shopId: String(p.shopId ?? ''),
    supplier: String(p.supplier ?? ''),
    supplierId: p.supplierId ?? null,
    oneTimeSupplierName: p.oneTimeSupplierName ?? null,
    oneTimeSupplierPhone: p.oneTimeSupplierPhone ?? null,
    oneTimeSupplierEmail: p.oneTimeSupplierEmail ?? null,
    rfqId: p.rfqId ?? null,
    contractId: p.contractId ?? null,
    status: (p.status as PurchaseOrder['status'] | undefined) ?? 'DRAFT',
    lifecycleStatus: String(p.lifecycleStatus ?? p.status ?? ''),
    remarks: p.remarks ?? null,
    customFields: p.customFields ?? null,
    currency: String(p.currency ?? 'INR'),
    totalValue: p.totalValue != null ? Number(p.totalValue) : null,
    createdAt: String(p.createdAt ?? ''),
    updatedAt: String(p.updatedAt ?? ''),
    shop: p.shop,
    items: Array.isArray(p.items) ? (p.items as PurchaseOrderItem[]) : [],
    receiptProgress: Array.isArray(p.receiptProgress) ? (p.receiptProgress as ReceiptProgress[]) : [],
  };
}

/** The purchase order list, page by page to the end. `lifecycle`: how much has come, or what is still to come, from a server that knows it (`orderFilter`). */
export function usePurchaseOrderList({ shopId, lifecycle, search }: { shopId?: string; lifecycle?: OrderFilter; search?: string }) {
  const params = { search, shop_id: shopId, lifecycle };
  return usePagedList<PurchaseOrder>({
    queryKey: [...poKeys.list(params), 'pages'],
    path: '/purchase-orders',
    params,
    map: normalizePO,
    contract: purchaseOrderList,
    rowId: (po) => po.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One order as it is now. */
export const readPurchaseOrder = async (id: string): Promise<PurchaseOrder> => normalizePO(answerOf(purchaseOrderOne, (await api.get(`/purchase-orders/${id}`)).data));

/** `isFresh`: read again when the page opens, whatever the phone has of it. */
export function usePurchaseOrder(id: string, { isFresh = false }: { isFresh?: boolean } = {}) {
  return useQuery({ queryKey: poKeys.detail(id), queryFn: () => readPurchaseOrder(id), enabled: !!id, subscribed: useInFront(poKeys.detail(id)) || isFresh, ...(isFresh ? { refetchOnMount: 'always' as const } : {}) });
}

type OwnFields = { customFields?: Record<string, unknown> };

/** Saves a draft purchase order; the key makes a retry return the order it already made. */
export const postPurchaseOrder = async (body: PurchaseOrderCreateBody & OwnFields & LowStockSeen, key: string): Promise<PurchaseOrder> => normalizePO(answerOf(purchaseOrderCreate, (await api.post('/purchase-orders', body, { headers: idempotencyHeaders(key) })).data));

type Headers = Record<string, string>;
/** Changes a draft, when it is still the one of `headers` (`unmodifiedSince`, lib/kit/edit-rules). */
export const patchPurchaseOrder = (id: string, body: PurchaseOrderPatch & OwnFields, headers: Headers) => api.patch(`/purchase-orders/${id}`, body, { headers });

/** The steps on a purchase order, for hooks/use-step. */
export const confirmPurchaseOrder = (id: string, headers: Headers) => api.post(`/purchase-orders/${id}/confirm`, undefined, { headers });
/** An older server does not look at the reason. */
export const cancelPurchaseOrder = (id: string, reason: string, headers: Headers) => api.post(`/purchase-orders/${id}/cancel`, { reason }, { headers });
/** Emails it to the supplier with its PDF. The answer says whether it went or is queued. */
export const emailPurchaseOrder = async (id: string, headers: Headers): Promise<{ sent?: boolean; queued?: boolean; to?: string }> =>
  unwrapData<{ sent?: boolean; queued?: boolean; to?: string }>((await api.post(`/purchase-orders/${id}/send`, undefined, { headers })).data);

/** After an order was made or has changed: the lists, the figures of Home, what is on the way of what is low, and the requests it can be from. The page of the order reads itself. */
export function useRefreshPurchaseOrders(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [poKeys.lists(), dashboardKeys.all, alertKeys.all, mrKeys.all, reportKeys.all, quoteRequestKeys.all]) void queryClient.invalidateQueries({ queryKey });
    // What the phone receives against with no signal.
    void workCopy.markOld('orders');
  }, [queryClient]);
}

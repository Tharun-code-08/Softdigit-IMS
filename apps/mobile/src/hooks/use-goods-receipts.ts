import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { receiptDocument, receiptDocumentList, type ReceiptDocumentAnswer } from '@/contracts/goods';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf } from '@/lib/answer-check';
import type { ReceiptPatch } from '@/lib/documents/receipt-edit';
import { grKeys, poKeys, productKeys, dashboardKeys, alertKeys, reportKeys } from '@/lib/query-keys';
import { QUERY_STALE_TIME } from '@/lib/constants';
import type { Entered, ExpiryRule } from '@/lib/receipt-form';
import { workCopy } from '@/lib/work-copy-store';

export type GoodsReceiptItem = {
  id: string;
  productId: string;
  quantity: number;
  uom: string;
  purchaseRate: number;
  lineValue: number;
  batchNumber?: string | null;
  serialNumber?: string | null;
  expiryDate?: string | null;
  product: { id: string; productCode: string; description: string; uom?: string; expiryTracking?: ExpiryRule; isSerialised?: boolean };
  /** From here on only on a receipt that was read by itself. */
  storageLocationId?: string | null;
  serialNumbers?: string[];
} & Entered;

export type GoodsReceipt = {
  id: string;
  grNumber: string;
  grDate: string;
  shopId: string;
  purchaseOrderId?: string | null;
  purchaseOrder?: { poNumber: string } | null;
  receiptType: 'FULL' | 'PARTIAL';
  receiptSource: 'PURCHASE_ORDER' | 'OUTSIDE';
  supplierName: string;
  supplierRef?: string | null;
  remarks?: string | null;
  status: string;
  totalValue: number;
  postedAt?: string | null;
  createdAt: string;
  updatedAt: string;
  shop?: { shopName: string };
  items: GoodsReceiptItem[];
  /** The company's own fields. Only on a receipt that was read by itself. */
  customFields?: Record<string, unknown> | null;
  /** Detail only: bills raised on this receipt (void ones left out), mobile 2.4. */
  supplierBills?: { id: string; billNumber: string; billDate: string; status: string; totalValue: number }[];
};

function normalizeGR(raw: unknown): GoodsReceipt {
  const r = raw as ReceiptDocumentAnswer;
  return {
    id: String(r.id ?? ''),
    grNumber: String(r.grNumber ?? ''),
    grDate: String(r.grDate ?? ''),
    shopId: String(r.shopId ?? ''),
    purchaseOrderId: r.purchaseOrderId ?? null,
    purchaseOrder: r.purchaseOrder ?? null,
    receiptType: (r.receiptType as GoodsReceipt['receiptType'] | undefined) ?? 'FULL',
    receiptSource: (r.receiptSource as GoodsReceipt['receiptSource'] | undefined) ?? 'PURCHASE_ORDER',
    supplierName: String(r.supplierName ?? ''),
    supplierRef: r.supplierRef ?? null,
    remarks: r.remarks ?? null,
    status: String(r.status ?? 'DRAFT'),
    totalValue: Number(r.totalValue ?? 0) || sumLineValues(r.items),
    postedAt: r.postedAt ?? null,
    createdAt: String(r.createdAt ?? ''),
    updatedAt: String(r.updatedAt ?? ''),
    shop: r.shop,
    items: Array.isArray(r.items) ? (r.items as GoodsReceiptItem[]) : [],
    supplierBills: Array.isArray(r.supplierBills)
      ? r.supplierBills.map((b) => ({ id: String(b.id ?? ''), billNumber: String(b.billNumber ?? ''), billDate: String(b.billDate ?? ''), status: String(b.status ?? ''), totalValue: Number(b.totalValue ?? 0) }))
      : undefined,
  };
}

/** The receipt list, page by page to the end. `search` only for a server that knows it (`document-search`): an older one leaves it out. */
export function useGoodsReceiptList({ shopId, status, search }: { shopId?: string; status?: string; search?: string }) {
  const params = { shop_id: shopId, status, search };
  return usePagedList<GoodsReceipt>({
    queryKey: [...grKeys.list(params), 'pages'],
    path: '/goods-receipts',
    params,
    sizeParam: 'take',
    map: normalizeGR,
    contract: receiptDocumentList,
    rowId: (gr) => gr.id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** One receipt as it is now. */
export async function readGoodsReceipt(id: string): Promise<GoodsReceipt> {
  const raw = answerOf(receiptDocument, (await api.get(`/goods-receipts/${id}`)).data);
  return { ...normalizeGR(raw), customFields: raw.customFields ?? null };
}

/** `isAnew`: read from the server when the page opens, whatever the phone has of it: for a form that changes it. */
export function useGoodsReceipt(id: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  return useQuery({ queryKey: grKeys.detail(id), queryFn: () => readGoodsReceipt(id), enabled: !!id, subscribed: useInFront(grKeys.detail(id)) || isAnew, ...(isAnew ? { refetchOnMount: 'always' as const } : {}) });
}

/** Sum of quantity x rate over the lines; used when the header total is missing or zero. */
function sumLineValues(items: unknown): number {
  if (!Array.isArray(items)) return 0;
  return items.reduce((sum: number, raw) => {
    const item = raw as { lineValue?: unknown; quantity?: unknown; purchaseRate?: unknown };
    const line = Number(item.lineValue) || Number(item.quantity) * Number(item.purchaseRate);
    return sum + (Number.isFinite(line) ? line : 0);
  }, 0);
}

/** Posts a draft, for hooks/use-step. New ones are saved by the queue (hooks/use-queue-form). */
export async function postGoodsReceipt(id: string, headers: Record<string, string>) {
  try {
    return await api.post(`/goods-receipts/${id}/post`, undefined, { headers });
  } finally {
    // Also after a lost answer: the phone would go on offering what has come in.
    void workCopy.markOld('orders');
  }
}

/** Changes a draft. The server compares no version, so the form reads it first. */
export const patchGoodsReceipt = (id: string, body: ReceiptPatch & { customFields?: Record<string, unknown> }) => api.patch(`/goods-receipts/${id}`, body);
export const deleteGoodsReceipt = (id: string, headers: Record<string, string>) => api.delete(`/goods-receipts/${id}`, { headers });

/** After a receipt was made or posted: the lists, the stock, what the orders still wait for, and the figures of Home. The page of the receipt reads itself. */
export function useRefreshGoodsReceipts(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [grKeys.lists(), productKeys.all, poKeys.all, dashboardKeys.all, alertKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

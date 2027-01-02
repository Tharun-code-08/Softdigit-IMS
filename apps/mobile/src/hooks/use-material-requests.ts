import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { unwrapData } from '@/lib/envelope';
import type { RequestBody } from '@/lib/material-request';
import type { ReorderRun } from '@/lib/reorder-check';
import { approvalKeys, dashboardKeys, poKeys, reportKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';

export type MaterialRequestStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'ORDERED' | 'CANCELLED';

export type MaterialRequest = {
  id: string;
  requestNumber: string;
  requestDate: string;
  requiredBy: string | null;
  purpose: 'PURCHASE' | 'TRANSFER';
  status: MaterialRequestStatus;
  notes: string | null;
  shopId: string;
  /** Null: the nightly check has made it. */
  requestedById: string | null;
  updatedAt?: string;
  approvalAssigneeId?: string | null;
  rejectionReason?: string | null;
  shop?: { id: string; shopName: string } | null;
  items?: { id: string; quantity: string | number; orderedQuantity?: string | number; notes?: string | null; product: { id: string; productCode: string; description: string; uom: string } }[];
  purchaseOrders?: { id: string; poNumber: string; status: string; supplier: string }[];
  transfers?: { id: string; transferNumber: string; status: string; fromShop?: { shopName: string } | null }[];
};

export const mrKeys = {
  all: ['material-requests'] as const,
  lists: () => [...mrKeys.all, 'list'] as const,
  list: (filters: Record<string, unknown>) => [...mrKeys.lists(), filters] as const,
  detail: (id: string) => [...mrKeys.all, 'detail', id] as const,
  approvers: () => [...mrKeys.all, 'approvers'] as const,
};

/** The list of material requests. An older server sends it as a whole, and knows no search in it. */
export function useMaterialRequestList({ shopId, status, search }: { shopId?: string; status?: MaterialRequestStatus; search?: string }) {
  const paged = useServerCan('document-search');
  const params = { shop_id: shopId, status };
  return usePagedList<MaterialRequest>({
    queryKey: [...mrKeys.list({ ...params, search }), 'pages'],
    path: '/material-requests',
    params,
    pagedParams: { search },
    paged,
    sizeParam: 'take',
    map: (raw) => raw as MaterialRequest,
    rowId: (request) => request.id,
  });
}

/** One request as it is now. */
export const readMaterialRequest = async (id: string): Promise<MaterialRequest> => unwrapData<MaterialRequest>((await api.get(`/material-requests/${id}`)).data);

/** `isAnew`: read again when the page opens, whatever the phone has of it, such as for a form that changes it. */
export function useMaterialRequest(id: string, { isAnew = false }: { isAnew?: boolean } = {}) {
  return useQuery({ queryKey: mrKeys.detail(id), queryFn: () => readMaterialRequest(id), enabled: !!id, subscribed: useInFront(mrKeys.detail(id)) || isAnew, ...(isAnew ? { refetchOnMount: 'always' as const } : {}) });
}

/** Who a request can be sent to: the company's other active members. */
export function useApprovers(enabled: boolean) {
  return useQuery({
    queryKey: mrKeys.approvers(),
    queryFn: async () => unwrapData<{ id: string; name: string }[]>((await api.get('/material-requests/approvers')).data),
    enabled,
    staleTime: 5 * 60_000,
  });
}

/** Saves a draft request; the key makes a retry return the request it already made. */
export const postMaterialRequest = async (body: RequestBody & { lowStockSeen?: { productId: string; quantity: number }[] }, key: string): Promise<MaterialRequest> => unwrapData<MaterialRequest>((await api.post('/material-requests', body, { headers: idempotencyHeaders(key) })).data);

/** Changes a draft, or one that was sent back. It is replaced as a whole, and the server compares no version. */
export const putMaterialRequest = (id: string, body: RequestBody) => api.put(`/material-requests/${id}`, body);

/** Makes a draft request for each shop, of what has a reorder quantity and is low with what is on the way. Without a shop: for all that the person may see. */
export const checkReorderLevels = async (shopId: string): Promise<ReorderRun> => unwrapData<ReorderRun>((await api.post('/material-requests/reorder-check', undefined, { params: shopId ? { shop_id: shopId } : {} })).data);

type Headers = Record<string, string>;
/** The lists of hooks/use-stock-transfers, which reads the requests again in its turn: so neither of the two needs the other. */
const TRANSFER_LISTS = ['stock-transfers', 'list'] as const;
/** The steps on a request, for hooks/use-step. */
export const submitMaterialRequest = (id: string, approverId: string, headers: Headers) => api.post(`/material-requests/${id}/submit`, { approverId }, { headers });
export const cancelMaterialRequest = (id: string, headers: Headers) => api.post(`/material-requests/${id}/cancel`, undefined, { headers });
/** Makes a draft purchase order of what is still to order, and answers with it. */
export const orderMaterialRequest = async (id: string, supplier: string, headers: Headers): Promise<{ id: string; poNumber: string }> =>
  unwrapData<{ id: string; poNumber: string }>((await api.post(`/material-requests/${id}/purchase-order`, { supplier }, { headers })).data);

/** Makes a draft stock transfer from this shop of what is still to move, and answers with it. */
export const moveMaterialRequest = async (id: string, fromShopId: string, headers: Headers): Promise<{ id: string; transferNumber: string }> =>
  unwrapData<{ id: string; transferNumber: string }>((await api.post(`/material-requests/${id}/transfer`, { fromShopId }, { headers })).data);

/** After a request was made or has changed: the lists, what is made of it, what is asked for of what is low, and what waits for approval. The page of the request reads itself. */
export function useRefreshMaterialRequests(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [mrKeys.lists(), poKeys.lists(), TRANSFER_LISTS, approvalKeys.all, dashboardKeys.all, reportKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

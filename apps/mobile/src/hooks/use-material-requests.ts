import { useCallback } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { unwrapData } from '@/lib/envelope';
import type { RequestBody } from '@/lib/material-request';
import { approvalKeys, poKeys } from '@/lib/query-keys';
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
  requestedById: string;
  approvalAssigneeId?: string | null;
  rejectionReason?: string | null;
  shop?: { id: string; shopName: string } | null;
  items?: { id: string; quantity: string | number; orderedQuantity?: string | number; notes?: string | null; product: { id: string; productCode: string; description: string; uom: string } }[];
  purchaseOrders?: { id: string; poNumber: string; status: string; supplier: string }[];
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

export function useMaterialRequest(id: string) {
  return useQuery({ queryKey: mrKeys.detail(id), queryFn: () => readMaterialRequest(id), enabled: !!id, subscribed: useInFront(mrKeys.detail(id)) });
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
export const postMaterialRequest = async (body: RequestBody, key: string): Promise<MaterialRequest> => unwrapData<MaterialRequest>((await api.post('/material-requests', body, { headers: idempotencyHeaders(key) })).data);

type Headers = Record<string, string>;
/** The steps on a request, for hooks/use-step. */
export const submitMaterialRequest = (id: string, approverId: string, headers: Headers) => api.post(`/material-requests/${id}/submit`, { approverId }, { headers });
export const cancelMaterialRequest = (id: string, headers: Headers) => api.post(`/material-requests/${id}/cancel`, undefined, { headers });
/** Makes a draft purchase order of what is still to order, and answers with it. */
export const orderMaterialRequest = async (id: string, supplier: string, headers: Headers): Promise<{ id: string; poNumber: string }> =>
  unwrapData<{ id: string; poNumber: string }>((await api.post(`/material-requests/${id}/purchase-order`, { supplier }, { headers })).data);

/** After a request was made or has changed: the lists, the orders and what waits for approval. The page of the request reads itself. */
export function useRefreshMaterialRequests(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [mrKeys.lists(), poKeys.lists(), approvalKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

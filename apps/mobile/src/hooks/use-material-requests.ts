import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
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
  items?: { id: string; quantity: string | number; orderedQuantity?: string | number; product: { id: string; productCode: string; description: string; uom: string } }[];
  purchaseOrders?: { id: string; poNumber: string; status: string; supplier: string }[];
};

export const mrKeys = {
  all: ['material-requests'] as const,
  list: () => [...mrKeys.all, 'list'] as const,
  detail: (id: string) => [...mrKeys.all, 'detail', id] as const,
  approvers: () => [...mrKeys.all, 'approvers'] as const,
};

export function useMaterialRequests() {
  return useQuery({
    queryKey: mrKeys.list(),
    queryFn: async () => {
      const rows = unwrapData<MaterialRequest[]>((await api.get('/material-requests')).data);
      return Array.isArray(rows) ? rows : [];
    },
  });
}

export function useMaterialRequest(id: string) {
  return useQuery({
    queryKey: mrKeys.detail(id),
    queryFn: async () => unwrapData<MaterialRequest>((await api.get(`/material-requests/${id}`)).data),
    enabled: !!id,
  });
}

/** Who a request can be sent to (A17): the company's other active members. */
export function useApprovers(enabled: boolean) {
  return useQuery({
    queryKey: mrKeys.approvers(),
    queryFn: async () => unwrapData<{ id: string; name: string }[]>((await api.get('/material-requests/approvers')).data),
    enabled,
    staleTime: 5 * 60_000,
  });
}

export type MaterialRequestBody = { shopId: string; purpose: 'PURCHASE' | 'TRANSFER'; requiredBy?: string; notes?: string; items: { productId: string; quantity: number; notes?: string }[] };

/** Saves a draft request; the key makes a retry return the request it already made. */
export function useCreateMaterialRequest() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body }: { key: string; body: MaterialRequestBody }) =>
      unwrapData<MaterialRequest>((await api.post('/material-requests', body, { headers: idempotencyHeaders(key) })).data),
    onSuccess: () => void qc.invalidateQueries({ queryKey: mrKeys.all }),
  });
}

type Action = { kind: 'submit'; id: string; approverId: string } | { kind: 'cancel'; id: string } | { kind: 'purchase-order'; id: string; supplier: string };

/** Send for approval, cancel, or turn an approved request into a draft purchase order. */
export function useMaterialRequestAction() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (action: Action) => {
      if (action.kind === 'submit') return unwrapData<MaterialRequest>((await api.post(`/material-requests/${action.id}/submit`, { approverId: action.approverId })).data);
      if (action.kind === 'cancel') return unwrapData<MaterialRequest>((await api.post(`/material-requests/${action.id}/cancel`)).data);
      return unwrapData<{ id: string; poNumber: string }>((await api.post(`/material-requests/${action.id}/purchase-order`, { supplier: action.supplier })).data);
    },
    onSettled: () => {
      void qc.invalidateQueries({ queryKey: mrKeys.all });
      void qc.invalidateQueries({ queryKey: poKeys.all });
      void qc.invalidateQueries({ queryKey: approvalKeys.all });
    },
  });
}

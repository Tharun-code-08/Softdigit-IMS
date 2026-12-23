import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { patchIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B3.3: material requests (`/material-requests`), approved through the approvals inbox. */

export type MaterialRequestStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'ORDERED' | 'CANCELLED';
export type MaterialRequestPurpose = 'PURCHASE' | 'TRANSFER';
export type MaterialRequestLine = { id?: string; productId: string; quantity: string | number; orderedQuantity?: string | number; notes?: string | null; product?: { id: string; productCode: string; description: string; uom: string } };
export type MaterialRequest = {
  id: string;
  requestNumber: string;
  requestDate: string;
  requiredBy: string | null;
  purpose: MaterialRequestPurpose;
  status: MaterialRequestStatus;
  source: 'MANUAL' | 'REORDER';
  notes: string | null;
  requestedById: string | null;
  approvalAssigneeId: string | null;
  approvalId: string | null;
  rejectionReason: string | null;
  shopId: string;
  shop: { id: string; shopNumber: string; shopName: string };
  items?: MaterialRequestLine[];
  _count?: { items: number };
  /** B3.3c: the documents made from it. */
  purchaseOrders?: { id: string; poNumber: string; status: string; supplier: string }[];
  rfqs?: { id: string; rfqNumber: string; status: string }[];
  transfers?: { id: string; transferNumber: string; status: string; fromShop?: { shopName: string } }[];
};
export type MaterialRequestInput = { shopId?: string; purpose: MaterialRequestPurpose; requiredBy?: string; notes?: string; items: { productId: string; quantity: number; notes?: string }[] };

export const MATERIAL_REQUEST_STATUS_LABEL: Record<MaterialRequestStatus, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Waiting for approval',
  APPROVED: 'Approved',
  REJECTED: 'Rejected',
  ORDERED: 'Ordered',
  CANCELLED: 'Cancelled',
};

const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export function useMaterialRequests(filters: { status?: string; shopId?: string } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['material-requests', tenant, filters],
    queryFn: async () => apiData<MaterialRequest[]>(await api.get('/material-requests', { params: { status: filters.status || undefined, shop_id: filters.shopId || undefined } })) ?? [],
  });
}

export function useMaterialRequest(id: string | null | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['material-requests', tenant, 'one', id],
    queryFn: async () => apiData<MaterialRequest>(await api.get(`/material-requests/${id}`)),
    enabled: !!id,
  });
}

function useRequestMutation<V>(fn: (vars: V) => Promise<unknown>, optimistic?: (vars: V) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (vars: V) => apiData<MaterialRequest>((await fn(vars)) as never), optimistic,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['material-requests'] }),
  });
}

export const useCreateMaterialRequest = () => useRequestMutation((input: MaterialRequestInput) => api.post('/material-requests', input));
export const useUpdateMaterialRequest = () => useRequestMutation(({ id, input }: { id: string; input: MaterialRequestInput }) => api.put(`/material-requests/${id}`, input));
/**
 * Who a request can be sent to for approval: the company's other active members. Staff cannot read the people
 * list (user:manage), so this asks the requests' own route.
 */
export function useMaterialRequestApprovers(enabled = true) {
  return useQuery({
    queryKey: ['material-requests', 'approvers'],
    queryFn: async () => apiData<{ id: string; name: string }[]>(await api.get('/material-requests/approvers')),
    enabled,
  });
}

export const useSubmitMaterialRequest = () => useRequestMutation(({ id, approverId }: { id: string; approverId: string }) => api.post(`/material-requests/${id}/submit`, { approverId }), ({ id }) => patchIn(['material-requests'], id, { status: 'PENDING_APPROVAL' }));
export type ReorderRun = { requests: { id: string; requestNumber: string; shopId: string; lines: number }[]; checked: number; skippedOpen: number };
/** B3.3b: raises requests now for products at or below their reorder level (as the nightly run does). */
export function useReorderCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (shopId?: string) => apiData<ReorderRun>(await api.post('/material-requests/reorder-check', undefined, { params: { shop_id: shopId || undefined } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['material-requests'] }),
  });
}
export const useCancelMaterialRequest = () => useRequestMutation((id: string) => api.post(`/material-requests/${id}/cancel`), (id) => patchIn(['material-requests'], id, { status: 'CANCELLED' }));

/** B3.3c: documents made from an approved request, for what is still to order. */
function useMakeDocument<V>(fn: (vars: V) => Promise<unknown>, optimistic?: (vars: V) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (vars: V) => apiData<{ id: string; poNumber?: string; rfqNumber?: string; transferNumber?: string }>((await fn(vars)) as never), optimistic,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['material-requests'] }),
  });
}
export const useMakePurchaseOrder = () => useMakeDocument(({ id, supplier }: { id: string; supplier: string }) => api.post(`/material-requests/${id}/purchase-order`, { supplier }));
export const useMakeRfq = () => useMakeDocument((id: string) => api.post(`/material-requests/${id}/rfq`));
export const useMakeTransfer = () => useMakeDocument(({ id, fromShopId }: { id: string; fromShopId: string }) => api.post(`/material-requests/${id}/transfer`, { fromShopId }));

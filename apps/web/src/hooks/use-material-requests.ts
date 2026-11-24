import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';

/** B3.3: material requests (`/material-requests`), approved through the approvals inbox. */

export type MaterialRequestStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'ORDERED' | 'CANCELLED';
export type MaterialRequestPurpose = 'PURCHASE' | 'TRANSFER';
export type MaterialRequestLine = { id?: string; productId: string; quantity: string | number; notes?: string | null; product?: { id: string; productCode: string; description: string; uom: string } };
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

function useRequestMutation<V>(fn: (vars: V) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (vars: V) => apiData<MaterialRequest>((await fn(vars)) as never),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['material-requests'] }),
  });
}

export const useCreateMaterialRequest = () => useRequestMutation((input: MaterialRequestInput) => api.post('/material-requests', input));
export const useUpdateMaterialRequest = () => useRequestMutation(({ id, input }: { id: string; input: MaterialRequestInput }) => api.put(`/material-requests/${id}`, input));
export const useSubmitMaterialRequest = () => useRequestMutation(({ id, approverId }: { id: string; approverId: string }) => api.post(`/material-requests/${id}/submit`, { approverId }));
export type ReorderRun = { requests: { id: string; requestNumber: string; shopId: string; lines: number }[]; checked: number; skippedOpen: number };
/** B3.3b: raises requests now for products at or below their reorder level (as the nightly run does). */
export function useReorderCheck() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (shopId?: string) => apiData<ReorderRun>(await api.post('/material-requests/reorder-check', undefined, { params: { shop_id: shopId || undefined } })),
    onSuccess: () => qc.invalidateQueries({ queryKey: ['material-requests'] }),
  });
}
export const useCancelMaterialRequest =() => useRequestMutation((id: string) => api.post(`/material-requests/${id}/cancel`));

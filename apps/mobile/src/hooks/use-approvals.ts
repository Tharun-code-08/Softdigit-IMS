import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys } from '@/lib/query-keys';

export type ApprovalType =
  | 'GOODS_RECEIPT'
  | 'PURCHASE_ORDER'
  | 'RFQ'
  | 'SALES_QUOTATION'
  | 'WAREHOUSE_TRANSFER'
  | 'INVENTORY_ADJUSTMENT';

export type ApprovalRequest = {
  id: string;
  approvalType: ApprovalType;
  referenceId: string;
  status: 'PENDING' | 'APPROVED' | 'REJECTED';
  documentNumber?: string | null;
  amount?: number | null;
  description?: string | null;
  requiredAt?: string | null;
  createdAt: string;
};

/** GET /approvals answers `{ data: [...], total, ... }`, optionally inside the API's own envelope. */
function toApprovalList(payload: unknown): ApprovalRequest[] {
  const first = unwrapData<unknown>(payload);
  if (Array.isArray(first)) return first as ApprovalRequest[];
  const second = unwrapData<unknown>(first);
  return Array.isArray(second) ? (second as ApprovalRequest[]) : [];
}

/** Requests waiting on the signed-in user, oldest first. */
export function usePendingApprovals() {
  return useQuery({
    queryKey: approvalKeys.pending(),
    queryFn: async () => {
      const res = await api.get('/approvals', {
        params: { status: 'PENDING', limit: 50, sortBy: 'createdAt', sortOrder: 'asc' },
      });
      return toApprovalList(res.data);
    },
  });
}

export function useApproveApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/approvals/${id}/approve`, {});
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: approvalKeys.all }),
  });
}

export function useRejectApproval() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async ({ id, rejectionReason }: { id: string; rejectionReason: string }) => {
      await api.post(`/approvals/${id}/reject`, { rejectionReason });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: approvalKeys.all }),
  });
}

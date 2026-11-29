import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys, notificationKeys } from '@/lib/query-keys';
import type { ApprovalComment, ApprovalRequest } from '@/lib/approval-rules';

export type { ApprovalRequest, ApprovalType } from '@/lib/approval-rules';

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

/** One request with who asked (mobile P14). */
export function useApproval(id: string | undefined) {
  return useQuery({
    queryKey: approvalKeys.detail(id ?? ''),
    enabled: !!id,
    queryFn: async () => unwrapData<ApprovalRequest>((await api.get(`/approvals/${id}`)).data),
  });
}

export function useApprovalComments(id: string | undefined) {
  return useQuery({
    queryKey: approvalKeys.comments(id ?? ''),
    enabled: !!id,
    queryFn: async () => {
      const list = unwrapData<unknown>((await api.get(`/approvals/${id}/comments`)).data);
      return (Array.isArray(list) ? list : []) as ApprovalComment[];
    },
  });
}

export function useAddApprovalComment(id: string) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (comment: string) => {
      await api.post(`/approvals/${id}/comments`, { comment });
    },
    onSuccess: () => qc.invalidateQueries({ queryKey: approvalKeys.comments(id) }),
  });
}

/** A decision also changes the notifications (the requester's, and this person's count). */
function useAfterDecision() {
  const qc = useQueryClient();
  return () => Promise.all([qc.invalidateQueries({ queryKey: approvalKeys.all }), qc.invalidateQueries({ queryKey: notificationKeys.all })]);
}

/**
 * Approve. A journal or payment entry from the phone needs "Confirm it's you": the server answers
 * STEP_UP_REQUIRED and the API client confirms and retries once (P10).
 */
export function useApproveApproval() {
  const after = useAfterDecision();
  return useMutation({
    mutationFn: async (id: string) => {
      await api.post(`/approvals/${id}/approve`, {});
    },
    onSuccess: after,
  });
}

export function useRejectApproval() {
  const after = useAfterDecision();
  return useMutation({
    mutationFn: async ({ id, rejectionReason }: { id: string; rejectionReason: string }) => {
      await api.post(`/approvals/${id}/reject`, { rejectionReason });
    },
    onSuccess: after,
  });
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys, notificationKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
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

/** A comment under its key: sending it again does not add it twice (hooks/use-save-once). */
export async function sendApprovalComment(id: string, comment: string, key: string): Promise<void> {
  await api.post(`/approvals/${id}/comments`, { comment }, { headers: idempotencyHeaders(key) });
}

/**
 * Sends a decision. An answer that did not come back, or a request decided meanwhile, is looked
 * up: if it already stands as asked, that is the outcome.
 */
async function decide(id: string, wanted: ApprovalRequest['status'], send: () => Promise<unknown>): Promise<void> {
  try {
    await send();
  } catch (error) {
    const now = await api
      .get(`/approvals/${id}`)
      .then((res) => unwrapData<ApprovalRequest>(res.data))
      .catch(() => null);
    if (now?.status !== wanted) throw error;
  }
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
    mutationFn: (id: string) => decide(id, 'APPROVED', () => api.post(`/approvals/${id}/approve`, {})),
    onSettled: after,
  });
}

export function useRejectApproval() {
  const after = useAfterDecision();
  return useMutation({
    mutationFn: ({ id, rejectionReason }: { id: string; rejectionReason: string }) =>
      decide(id, 'REJECTED', () => api.post(`/approvals/${id}/reject`, { rejectionReason })),
    onSettled: after,
  });
}

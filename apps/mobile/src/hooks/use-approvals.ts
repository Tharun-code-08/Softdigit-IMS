import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys, notificationKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { boxParams, type ApprovalBox, type ApprovalComment, type ApprovalRequest, type DecidedStatus } from '@/lib/approval-rules';

export type { ApprovalRequest, ApprovalType } from '@/lib/approval-rules';

/** One of the three lists, page by page to the end. */
export function useApprovalList(box: ApprovalBox, decided: DecidedStatus, enabled = true): PagedList<ApprovalRequest> {
  return usePagedList<ApprovalRequest>({
    enabled,
    queryKey: approvalKeys.list(box, box === 'decided' ? decided : ''),
    path: '/approvals',
    params: boxParams(box, decided),
    map: (raw) => raw as ApprovalRequest,
    rowId: (approval) => approval.id,
  });
}

/**
 * How many requests wait on the signed-in person. Read when a page that shows it, or the app, comes to the front, when the number at the bell
 * changes and when a push arrives (hooks/use-notifications), and never by the clock.
 */
export function useApprovalCount(enabled = true) {
  return useQuery({
    queryKey: approvalKeys.count(),
    enabled,
    subscribed: useInFront(),
    // Coming to the front is told twice, by the page and by its address.
    staleTime: 5_000,
    queryFn: async () => Number(unwrapData<{ count?: number }>((await api.get('/approvals/count/pending')).data)?.count ?? 0),
  });
}

/** One request with who asked (mobile P14). */
export function useApproval(id: string | undefined) {
  return useQuery({
    queryKey: approvalKeys.detail(id ?? ''),
    enabled: !!id,
    subscribed: useInFront(approvalKeys.detail(id ?? '')),
    queryFn: async () => unwrapData<ApprovalRequest>((await api.get(`/approvals/${id}`)).data),
  });
}

export function useApprovalComments(id: string | undefined) {
  return useQuery({
    queryKey: approvalKeys.comments(id ?? ''),
    enabled: !!id,
    subscribed: useInFront(approvalKeys.comments(id ?? '')),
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

/** A decision also changes the notifications (the requester's, and this person's count), and what was decided about, of whatever kind: that is read again when it is opened. */
function useAfterDecision() {
  const qc = useQueryClient();
  return async () => {
    await qc.invalidateQueries({ refetchType: 'none' });
    await Promise.all([qc.invalidateQueries({ queryKey: approvalKeys.all }), qc.invalidateQueries({ queryKey: notificationKeys.all })]);
  };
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

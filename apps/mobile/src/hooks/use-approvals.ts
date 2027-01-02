import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { approvalList, approvalOne } from '@/contracts/start';
import { answerOf } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { approvalKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { boxParams, type ApprovalBox, type ApprovalComment, type ApprovalRequest, type DecidedStatus } from '@/lib/approval-rules';

export type { ApprovalRequest } from '@/lib/approval-rules';

/** One of the three lists, page by page to the end. */
export function useApprovalList(box: ApprovalBox, decided: DecidedStatus, enabled = true): PagedList<ApprovalRequest> {
  return usePagedList<ApprovalRequest>({
    enabled,
    queryKey: approvalKeys.list(box, box === 'decided' ? decided : ''),
    path: '/approvals',
    params: boxParams(box, decided),
    map: (raw) => raw as ApprovalRequest,
    contract: approvalList,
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

/** One request as it is now, with who asked. */
export const readApproval = async (id: string): Promise<ApprovalRequest> => answerOf(approvalOne, (await api.get(`/approvals/${id}`)).data) as ApprovalRequest;

export function useApproval(id: string | undefined) {
  return useQuery({
    queryKey: approvalKeys.detail(id ?? ''),
    enabled: !!id,
    subscribed: useInFront(approvalKeys.detail(id ?? '')),
    queryFn: () => readApproval(id ?? ''),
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

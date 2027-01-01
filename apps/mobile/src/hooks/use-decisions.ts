import { useRef, useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useStep, type StepResult } from '@/hooks/use-step';
import type { ApprovalRequest } from '@/lib/approval-rules';
import { unwrapData } from '@/lib/envelope';
import { APPROVE, decidedBy, REJECT } from '@/lib/kit/actions/approval';
import { rereadRecord } from '@/lib/kit/reread';
import { approvalKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

const readApproval = async (id: string) => unwrapData<ApprovalRequest>((await api.get(`/approvals/${id}`)).data);
type Headers = Record<string, string>;

/**
 * Approving and rejecting requests, one at a time: on the page of one (`shown`), and from the list. `about`: the request that the words of
 * `step` are about.
 */
export function useDecisions(shown?: ApprovalRequest) {
  const userId = useAuthStore((state) => state.user?.id ?? '');
  const queryClient = useQueryClient();
  const [about, setAbout] = useState<ApprovalRequest | null>(null);
  const asked = useRef('');
  // Another tap must not change which request is read again after this one.
  const isBusy = useRef(false);

  const step = useStep<ApprovalRequest>({
    record: shown ?? about,
    reread: async () => {
      const id = asked.current;
      const now = await rereadRecord(queryClient, approvalKeys.detail(id), () => readApproval(id));
      if (now) setAbout(now);
      return now;
    },
    // A decision also changes the document, the stock or the books. The request itself was just read.
    onChanged: () => queryClient.invalidateQueries({ predicate: ({ queryKey }) => !(queryKey[0] === 'approvals' && queryKey[1] === 'detail') }),
  });

  async function decide(request: ApprovalRequest, take: () => Promise<StepResult>): Promise<StepResult> {
    if (isBusy.current) return { end: 'ignored' };
    isBusy.current = true;
    // What was said about another request does not stand over this one.
    if (asked.current !== request.id) step.clear();
    asked.current = request.id;
    setAbout(request);
    try {
      return await take();
    } finally {
      isBusy.current = false;
    }
  }

  return {
    step,
    about,
    /** It waits: a decision is on its way, or it is not known yet what became of one about another request. That one is settled first. */
    isHeld: (request: ApprovalRequest) => step.busy !== null || (step.unknown !== null && about?.id !== request.id),
    /** Asks first. `onDone`: once it is approved, with whether the person is still on the page. */
    approve: (request: ApprovalRequest, onDone?: (isHere: boolean) => void) =>
      decide(request, () =>
        step.take(request, {
          id: 'approve',
          rules: { ...APPROVE, stands: decidedBy(userId, 'APPROVED') },
          send: (headers: Headers) => api.post(`/approvals/${request.id}/approve`, {}, { headers }),
          onDone: (_result, isHere) => onDone?.(isHere),
        }),
      ),
    reject: (request: ApprovalRequest, rejectionReason: string) =>
      decide(request, () =>
        step.take(request, {
          id: 'reject',
          rules: { ...REJECT, stands: decidedBy(userId, 'REJECTED', rejectionReason) },
          send: (headers: Headers) => api.post(`/approvals/${request.id}/reject`, { rejectionReason }, { headers }),
        }),
      ),
  };
}
export type Decisions = ReturnType<typeof useDecisions>;

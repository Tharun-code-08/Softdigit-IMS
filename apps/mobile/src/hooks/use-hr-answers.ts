import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { NO_SIGNAL_WORDS, NotSentError } from '@/lib/errors';
import { answeredOf, DONE, type Answered, type AnswerRequest } from '@/lib/hr/answer-request';
import { lineKey, type HrApproval } from '@/lib/hr/approval-line';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { LeaveDetail } from '@/lib/hr/leave-types';
import { isOnline } from '@/lib/network';

export type HrAnswers = {
  /** What came of it, or null when an answer to this line is under way already. Throws when the server refused all of it. */
  send: (line: HrApproval, request: AnswerRequest) => Promise<Answered | null>;
  /** From the tap until the list is read again: this line cannot be answered meanwhile. */
  isBusy: (line: HrApproval) => boolean;
};

/**
 * Sends the answers of a page, one at a time for each line, and reads the list, the numbers and the leave again after each.
 * Not a mutation of React Query: that would keep names and reasons in its memory, which a closing door does not clear
 * (lib/hr/hr-data). An answer is never kept to be sent later.
 */
export function useHrAnswers(): HrAnswers {
  const qc = useQueryClient();
  const underWay = useRef(new Set<string>());
  const [busy, setBusy] = useState<ReadonlySet<string>>(new Set());

  async function send(line: HrApproval, { path, body }: AnswerRequest): Promise<Answered | null> {
    const key = lineKey(line);
    // Two quick taps come before anything is drawn again, so the state alone would let the second one through.
    if (underWay.current.has(key)) return null;
    if (!isOnline()) throw new NotSentError(NO_SIGNAL_WORDS);
    underWay.current.add(key);
    setBusy(new Set(underWay.current));
    try {
      const { data } = await api.post(path, body ?? {});
      // An answer about a phone has no lines: that it came says all.
      return body ? answeredOf(unwrapData(data)) : DONE;
    } finally {
      // Also after a refusal: then somebody else has often decided.
      void Promise.all([hrKeys.attendance, hrKeys.leave].map((queryKey) => qc.invalidateQueries({ queryKey }))).finally(() => {
        underWay.current.delete(key);
        setBusy(new Set(underWay.current));
      });
    }
  }

  return { send, isBusy: (line) => busy.has(lineKey(line)) };
}

/** One request for leave with what it takes now, read anew each time its window opens. */
export function useHrLeaveRequest(id: string) {
  return useQuery({
    queryKey: hrKeys.leaveRequest(id),
    staleTime: 0,
    queryFn: async () => unwrapData<LeaveDetail>((await api.get(`/hr-leave/requests/${encodeURIComponent(id)}`)).data),
  });
}

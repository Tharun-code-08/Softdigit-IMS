import { useCallback, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { showToast } from '@/components/Toast';
import { useInFront } from '@/hooks/use-in-front';
import { crmKeys } from '@/lib/crm/crm-keys';
import { takeStep, unsentSteps } from '@/lib/crm/send-steps';
import type { NewStep } from '@/lib/crm/steps';
import { describeError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { waitingKeys } from '@/lib/query-keys';
import { useAuthStore } from '@/store/authStore';

/** What this person did that is not sent yet, in the company that is open. */
export function useUnsentSteps() {
  const user = useAuthStore((s) => s.user);
  const queryKey = waitingKeys.steps(user?.id, user?.companyId);
  // It is read from the phone, and never from the server.
  return useQuery({ queryKey, queryFn: unsentSteps, subscribed: useInFront(queryKey), staleTime: 0, networkMode: 'always' });
}

export const KEPT_WORDS = 'No connection. It is kept on this phone and sent when you are back online.';

/**
 * For the forms of the CRM. `take` answers true once the step is done or safely kept, and the form can close. Otherwise
 * `problem` says why, and what was typed is still there. `onAnswer` gets what the server said, when it did.
 */
export function useTakeStep() {
  const client = useQueryClient();
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const take = useCallback(async <T,>(step: NewStep, { saved, onAnswer }: { saved: string; onAnswer?: (answer: T) => void }): Promise<boolean> => {
    setBusy(true);
    setProblem(null);
    try {
      const ended = await takeStep<T>(step);
      if (ended.sent) {
        onAnswer?.(ended.answer);
        showToast(saved);
        void client.invalidateQueries({ queryKey: crmKeys.all });
      } else showToast(KEPT_WORDS, 'info', 4000);
      return true;
    } catch (error) {
      haptics.warning();
      setProblem(describeError(error, 'Could not save. Try again.').message);
      return false;
    } finally {
      setBusy(false);
    }
  }, [client]);
  return { take, busy, problem, setProblem };
}

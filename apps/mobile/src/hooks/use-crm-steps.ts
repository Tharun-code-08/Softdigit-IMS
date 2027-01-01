import { useCallback, useEffect, useState } from 'react';
import { AppState } from 'react-native';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { showToast } from '@/components/Toast';
import { crmKeys, UNSENT_KEY } from '@/lib/crm/crm-keys';
import { stepsElsewhere, syncCrmSteps, takeStep, unsentSteps } from '@/lib/crm/send-steps';
import type { NewStep } from '@/lib/crm/steps';
import { describeError } from '@/lib/errors';
import { haptics } from '@/lib/haptics';
import { onReconnect } from '@/lib/network';
import { useAuthStore } from '@/store/authStore';

const RETRY_MS = 60_000;

/** Sends what was done in the CRM without a connection: now, when it is back, when the app comes to the front and from time to time. */
export function useCrmSteps(): void {
  const userId = useAuthStore((s) => s.user?.id);
  const companyId = useAuthStore((s) => s.user?.companyId);
  useEffect(() => {
    const sync = () => void syncCrmSteps().catch(() => undefined);
    sync();
    const stopListening = onReconnect(sync);
    const subscription = AppState.addEventListener('change', (state) => {
      if (state === 'active') sync();
    });
    const retry = setInterval(() => {
      if (AppState.currentState === 'active') sync();
    }, RETRY_MS);
    return () => {
      stopListening();
      subscription.remove();
      clearInterval(retry);
    };
  }, [userId, companyId]);
}

/** What this person did that is not sent yet, in the company that is open. */
export const useUnsentSteps = () => useQuery({ queryKey: UNSENT_KEY, queryFn: unsentSteps, staleTime: 0 });
/** How many of them wait in the other companies of this person. */
export const useStepsElsewhere = (): number => useQuery({ queryKey: [...UNSENT_KEY, 'elsewhere'], queryFn: stepsElsewhere, staleTime: 0 }).data ?? 0;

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

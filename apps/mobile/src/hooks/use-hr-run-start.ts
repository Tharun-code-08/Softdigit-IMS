import { useRef, useState } from 'react';
import { router, type Href } from 'expo-router';
import { useQuery } from '@tanstack/react-query';
import { showToast } from '@/components/Toast';
import { useHrSender } from '@/hooks/use-hr-answers';
import { readEmployee } from '@/hooks/use-hr-employees';
import type { useHrForm } from '@/hooks/use-hr-form';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { describeError } from '@/lib/errors';
import { formatMonth } from '@/lib/hr/dates';
import { hrKeys, PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { stepProblem } from '@/lib/hr/run-requests';
import { existingRunIn, runByIdPath, startMonthRequest, startOtherRequest, STARTING, type extraRun, type leaverRun } from '@/lib/hr/run-start';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { newSaveKey } from '@/lib/save-key';

const THIS = 'start-run';

/**
 * Starts the run of a month, for HR or as the Owner's own, and opens it. There is one of each a month, so a second try after a lost answer
 * starts no second one: the list is read again after every try, and the server names the one that is there (`existing`). `onStarted`: before the
 * run opens, such as to close a window.
 */
export function useStartMonth(onStarted?: () => void) {
  const sender = useHrSender(PAYROLL_CHANGES);
  const screenOpen = useScreenOpen();
  const [refused, setRefused] = useState<{ text: string; existing: string | null }>({ text: '', existing: null });

  async function start(month: string, isOwn: boolean): Promise<void> {
    setRefused({ text: '', existing: null });
    try {
      const sent = await sender.send<{ id: string }>([THIS], startMonthRequest(month, isOwn));
      if (!sent) return;
      showToast(isOwn ? `Your own run of ${formatMonth(month)} started` : `${formatMonth(month)} run started`);
      if (!screenOpen()) return;
      onStarted?.();
      openHrAddress(runByIdPath(sent.data.id));
    } catch (error) {
      setRefused({ text: stepProblem(error, STARTING), existing: existingRunIn(error) });
    }
  }
  return { start, isBusy: sender.busy, problem: refused.text, existing: refused.existing, forget: () => setRefused({ text: '', existing: null }) };
}

/** Somebody by the id in the address, for whoever may see the staff. */
export const useNamedPerson = (id: string, maySee: boolean) => useQuery({ queryKey: hrKeys.employee(id), enabled: maySee && id !== '', staleTime: 5_000, queryFn: () => readEmployee(id) });

/**
 * Starts a leaver or an extra run from a form, which the run then takes the place of. The same content again goes with the same key, so that a lost
 * answer starts no second run. `refusal`: what leads on from a refusal: the run that is there already, or what is missing.
 */
export function useStartOther(form: Pick<ReturnType<typeof useHrForm>, 'submit' | 'leave'>) {
  const sender = useHrSender(PAYROLL_CHANGES);
  const lastKey = useRef<RequestKey | null>(null);
  const [refusal, setRefusal] = useState<{ existing: string | null; code: string | undefined } | null>(null);

  async function start(missing: Record<string, string>, runOf: () => ReturnType<typeof leaverRun> | ReturnType<typeof extraRun>, done: string): Promise<void> {
    setRefusal(null);
    const made = { id: '' };
    const isStarted = await form.submit(missing, async () => {
      const run = runOf();
      lastKey.current = requestKeyFor(lastKey.current, run, newSaveKey);
      try {
        const sent = await sender.send<{ id: string }>([THIS], startOtherRequest(run, lastKey.current.key));
        if (!sent) return STILL_SENDING;
        made.id = sent.data.id;
      } catch (error) {
        setRefusal({ existing: existingRunIn(error), code: describeError(error).code });
        throw error;
      }
    });
    if (!isStarted) return;
    showToast(done);
    form.leave(() => router.replace((hrRouteFor(runByIdPath(made.id)) ?? '/hr/payroll') as Href));
  }
  return { start, refusal, isBusy: sender.busy };
}

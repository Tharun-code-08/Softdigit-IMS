import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { confirmAction } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { useHrSender } from '@/hooks/use-hr-answers';
import { readEmployee } from '@/hooks/use-hr-employees';
import type { useHrForm } from '@/hooks/use-hr-form';
import { useScreenOpen } from '@/hooks/use-screen-open';
import { useSentTries } from '@/hooks/use-sent-tries';
import { describeError } from '@/lib/errors';
import { formatMonth } from '@/lib/hr/dates';
import { hrKeys, PAYROLL_CHANGES } from '@/lib/hr/hr-keys';
import { openHrAddress, replaceHrAddress } from '@/lib/hr/open-page';
import { stepProblem } from '@/lib/hr/run-requests';
import { ANOTHER_RUN, existingRunIn, runByIdPath, startMonthRequest, startOtherRequest, STARTING, type extraRun, type leaverRun } from '@/lib/hr/run-start';
import { STILL_SENDING } from '@/lib/hr/save-problem';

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
 * answer starts no second run, and about another one the person is asked first. `refusal`: what leads on from a refusal: the run that is there already, or what is missing.
 */
export function useStartOther(form: Pick<ReturnType<typeof useHrForm>, 'submit' | 'leave'>) {
  const sender = useHrSender(PAYROLL_CHANGES);
  const tries = useSentTries();
  const [refusal, setRefusal] = useState<{ existing: string | null; code: string | undefined } | null>(null);

  async function start(missing: Record<string, string>, runOf: () => ReturnType<typeof leaverRun> | ReturnType<typeof extraRun>, done: string): Promise<void> {
    setRefusal(null);
    const run = runOf();
    if (Object.keys(missing).length === 0 && tries.hasLost && !tries.isLost(run) && !(await confirmAction(ANOTHER_RUN))) return;
    const made = { id: '' };
    const isStarted = await form.submit(missing, async () => {
      try {
        const sent = await tries.send(run, (key) => sender.send<{ id: string }>([THIS], startOtherRequest(run, key)));
        if (!sent) return STILL_SENDING;
        made.id = sent.data.id;
      } catch (error) {
        setRefusal({ existing: existingRunIn(error), code: describeError(error).code });
        throw error;
      }
    });
    if (!isStarted) return;
    showToast(done);
    form.leave(() => replaceHrAddress(runByIdPath(made.id)));
  }
  return { start, refusal, isBusy: sender.busy };
}

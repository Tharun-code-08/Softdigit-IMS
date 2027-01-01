import { useRef, useState } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import type { HrSender } from '@/hooks/use-hr-answers';
import type { useHrForm } from '@/hooks/use-hr-form';
import { unwrapData } from '@/lib/envelope';
import { describeError } from '@/lib/errors';
import type { HrRequest } from '@/lib/hr/answer-request';
import { hrKeys } from '@/lib/hr/hr-keys';
import type { PayInput, PayInputs } from '@/lib/hr/input-types';
import { monthToShow } from '@/lib/hr/number-form';
import { isOtherRun } from '@/lib/hr/payroll-format';
import type { FullRun } from '@/lib/hr/run-types';
import { hasArrived, isAsKnown, keyRing, NOBODY_KNOWS, ONE_IS_DIFFERENT, saveInTurn, type Plan, type Stored } from '@/lib/hr/save-in-turn';
import { STILL_SENDING } from '@/lib/hr/save-problem';
import { orPayrollOff } from '@/lib/hr/switched-off';
import { newSaveKey } from '@/lib/save-key';

/** What is typed for the months of the new payroll. */

const FRESH_FOR = 5_000;
/** `ownerOnly`: the people of the Owner's own run. `runId`: a leaver or an extra run, for a month of it and its people alone. */
export type InputsAsked = { month: string; ownerOnly?: boolean; runId?: string };
/** Null while the new payroll is switched off. */
export const payInputsQuery = ({ month, ownerOnly = false, runId = '' }: InputsAsked) => ({
  queryKey: hrKeys.payInputs({ month, ownerOnly, runId }),
  queryFn: () => orPayrollOff(async () => unwrapData<PayInputs>((await api.get('/payroll/inputs', { params: { month, ...(ownerOnly ? { ownerOnly: true } : {}), ...(runId ? { runId } : {}) } })).data)),
});
function usePayInputs(asked: InputsAsked, enabled: boolean) {
  const query = useQuery({ ...payInputsQuery(asked), enabled, staleTime: FRESH_FOR });
  const { data, isError, isFetching, error } = query;
  // What this person may not see any more does not stay on the screen.
  const { status } = describeError(error);
  return { ...query, data: isError && (status === 403 || status === 404) ? undefined : data, isFresh: !isError && !isFetching };
}

/**
 * What is typed for the month of a run, and for a leaver or an extra run what is typed for the run itself (`own`) and the month that is shown
 * (`monthToShow`, lib/hr/number-form). `month` null: the run pays no month. `read`: the newest answer about that month, which throws without one.
 * `isFresh` of both: the list is the newest one. No window that adds something opens without it: after a lost answer an amount can be there already, and
 * a window that is opened anew sends another key.
 */
export function useRunInputs(run: FullRun, askedMonth: string | undefined, isInFront: boolean) {
  const queryClient = useQueryClient();
  const { ownerOnly } = run;
  const runId = isOtherRun(run) ? run.id : '';
  const own = usePayInputs({ month: run.month, ownerOnly, runId }, isInFront);
  const months = runId ? own.data?.run?.months ?? [] : [run.month];
  const month = monthToShow(months, askedMonth, run.month);
  const isOwnMonth = month === null || month === run.month;
  const others = usePayInputs({ month: month ?? run.month, ownerOnly, runId }, isInFront && !isOwnMonth);
  const read = (ofMonth: string) => queryClient.fetchQuery({ ...payInputsQuery({ month: ofMonth, ownerOnly, runId }), staleTime: 0 });
  return { own, months, month, shown: isOwnMonth ? own : others, read };
}

/** One of several requests that go out as one thing (`around`, hooks/use-hr-answers). */
async function ask({ method, path, body }: HrRequest): Promise<PayInput | null> {
  const { data } = await api.request<unknown>({ url: path, method: method ?? 'POST', data: body });
  return method === 'DELETE' ? null : unwrapData<PayInput>(data);
}

type Form<Values extends object> = Pick<ReturnType<typeof useHrForm<Values>>, 'values' | 'typed' | 'submit' | 'startFrom'>;
type Options<Kind extends string, Values extends { stored: Stored<Kind> }> = {
  form: Form<Values>;
  sender: HrSender;
  /** Whom it is about, so that nothing else goes out about them meanwhile. */
  about: string;
  kinds: readonly Kind[];
  /** The form with what is stored by now. What is typed stays over it. */
  formOf: (stored: Stored<Kind>) => Values;
  /** What would be sent of these values. `hasSaved`: some of them were saved by this window already. */
  planOf: (values: Values, hasSaved: boolean) => Plan<Kind>;
  /** What is stored now, by the server. Null: the person is not there any more. */
  read: () => Promise<Stored<Kind> | null>;
  /** With what stopped it, for a page that can lose the window by the next reading. */
  onProblem?: (text: string) => void;
};

/**
 * Saves the numbers of a window one after the other (lib/hr/save-in-turn). After a refusal the window goes on with what is stored by then: what was
 * saved before it is not sent again, and what somebody else has typed meanwhile stands beside what is typed here. `savedBefore`: those.
 */
export function useSaveInTurn<Kind extends string, Values extends { stored: Stored<Kind> }>({ form, sender, about, kinds, formOf, planOf, read, onProblem }: Options<Kind, Values>) {
  const [keys] = useState(() => keyRing(newSaveKey));
  const [savedBefore, setSavedBefore] = useState<readonly Kind[]>([]);
  /** An answer was lost, and nobody could read since what is stored. */
  const isUnsure = useRef(false);
  const hasSaved = useRef(false);

  const readNow = async (): Promise<Stored<Kind> | null> => {
    try {
      return await read();
    } catch {
      return null;
    }
  };

  /** Null: it was stopped, and the window says why. NOTHING: there was nothing to send. */
  async function save(): Promise<'SAVED' | 'NOTHING' | null> {
    setSavedBefore([]);
    let values = form.values;
    /** The number whose answer was lost is stored: that has to be said, and nobody is asked for it again. */
    let hasCome = false;
    if (isUnsure.current) {
      const found: { stored: Stored<Kind> | null } = { stored: null };
      const isAsBefore = await form.submit({}, async () => {
        const now = await readNow();
        if (!now) return NOBODY_KNOWS;
        isUnsure.current = false;
        found.stored = now;
        form.startFrom(formOf(now));
        return isAsKnown(now, values.stored, planOf(values, hasSaved.current).typed, kinds) ? undefined : ONE_IS_DIFFERENT;
      }, { changes: false });
      if (!isAsBefore || !found.stored) return null;
      hasCome = hasArrived(found.stored, values.stored, kinds);
      if (hasCome) hasSaved.current = true;
      values = { ...formOf(found.stored), ...form.typed };
    }
    const plan = planOf(values, hasSaved.current);
    const isDone = await form.submit(plan.problems, async () => {
      if (plan.changed.length === 0) return;
      const sent = await sender.around([about], () =>
        saveInTurn({ changed: plan.changed, typed: plan.typed, stored: values.stored, send: (kind) => ask(plan.requestOf(kind, (payload) => keys.keyFor(kind, payload))), read: readNow }));
      if (!sent) return STILL_SENDING;
      const { saved, stored, problem } = sent.data;
      isUnsure.current = sent.data.isUnsure;
      saved.forEach(keys.forget);
      if (saved.length > 0) hasSaved.current = true;
      if (!problem) return;
      form.startFrom(formOf(stored));
      setSavedBefore(saved);
      onProblem?.(problem.window || Object.values(problem.fields).join(' '));
      return problem;
    });
    return !isDone ? null : plan.changed.length > 0 || hasCome ? 'SAVED' : 'NOTHING';
  }
  return { save, savedBefore };
}

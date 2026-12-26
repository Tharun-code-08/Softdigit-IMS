import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';

/** What HR types for each person and a month of the new payroll. Months are YYYY-MM. Numbers and amounts travel as texts, so none is rounded. */

export const NUMBER_KINDS = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'] as const;
export type NumberKind = (typeof NUMBER_KINDS)[number];
export type AmountKind = 'EARNING' | 'DEDUCTION' | 'ARREARS_BY_HAND';

export type PayInput = {
  id: string;
  kind: NumberKind | AmountKind;
  component: { id: string; name: string } | null;
  /** One of the two, by the kind. */
  amount: string | null;
  number: string | null;
  reason: string;
  by: string;
  at: string;
};
export type InputPerson = {
  employee: { id: string; name: string; employeeCode: string };
  /** Whether whoever is signed in may change something here. */
  mayType: boolean;
  /** 0: the person is only here because something is typed. */
  employedDays: number;
  /** The numbers that count for this person. */
  takes: NumberKind[];
  /** The days on which extra hours, holidays worked and free days do not count, when these are only some of the days. */
  withoutExtras: { from: string; to: string }[];
  /** In the order in which they were typed. */
  inputs: PayInput[];
};
export type PayInputs = { month: string; people: InputPerson[] };

type NewInput = { employeeId: string; month: string; reason: string; /** Made once, so that sending it twice adds it once. */ key: string };
export type NewNumber = NewInput & { kind: NumberKind; number: string; /** The id of the number that the window showed; null: it showed none. */ replaces: string | null };
export type NewAmount = NewInput & { kind: AmountKind; componentId?: string; amount: string };

const PATH = '/payroll/inputs';

/** Null while the new payroll is not switched on for the company, or the server does not know it. */
export function usePayInputs(month: string) {
  const query = useQuery({
    // Under "payroll", so the lock of the HR pages takes it away too.
    queryKey: ['payroll', 'inputs', month],
    queryFn: async () => {
      try {
        return apiData(await api.get(PATH, { params: { month } })) as PayInputs;
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
  });
  // A failed refresh keeps the page, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

const send = async (input: NewNumber | NewAmount) => apiData(await api.post(PATH, input)) as PayInput;
const takeOut = (id: string) => api.delete(`${PATH}/${id}`);

/** Loads everything again, also after a refusal, which often means that somebody else was faster. The window waits for it. */
function usePayInputMutation<Input, Answer>(mutationFn: (input: Input) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => Promise.all([['payroll'], ['hr-history']].map((queryKey) => qc.invalidateQueries({ queryKey }))) });
}

export const useAddPayInput = () => usePayInputMutation((input: NewAmount) => send(input));
export const useTakeOutPayInput = () => usePayInputMutation((id: string) => takeOut(id));

/** A number to save, or the id of the one to take out. */
export type NumberStep = { kind: NumberKind; add: NewNumber } | { kind: NumberKind; takeOut: string };
/** `input`: what stands there now. */
export type NumberSaved = { kind: NumberKind; input: PayInput | null };

/** Sends one request after the other and stops at the first refusal. It is an answer here, because what went before it is saved. */
export const useSaveNumbers = () =>
  usePayInputMutation(async (steps: NumberStep[]) => {
    const saved: NumberSaved[] = [];
    for (const step of steps) {
      const { kind } = step;
      try {
        if ('add' in step) saved.push({ kind, input: await send(step.add) });
        else {
          await takeOut(step.takeOut);
          saved.push({ kind, input: null });
        }
      } catch (error: unknown) {
        return { saved, refused: { kind, error } };
      }
    }
    return { saved, refused: null };
  });

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';
import type { PfMissedPayer } from './use-payroll';

/** What HR types for each person and a month of the new payroll. Months are YYYY-MM. Numbers and amounts travel as texts, so none is rounded. */

export const NUMBER_KINDS = ['UNPAID_DAYS', 'HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED', 'FREE_DAYS'] as const;
export type NumberKind = (typeof NUMBER_KINDS)[number];
export type AmountKind = 'EARNING' | 'DEDUCTION' | 'ARREARS_BY_HAND' | 'INCOME_TAX' | 'COURT_ORDER' | 'NOTICE_PAY' | 'GRATUITY';
/** Typed for a leaver run, to work out what the unused leave is worth. EARLIER: of the last month with work, when none of the months that count has any. */
export type RunNumberKind = 'LEAVE_DAYS' | 'DAYS_WORKED' | 'PAY_BEFORE' | 'EARLIER_DAYS' | 'EARLIER_PAY';
/** With an amount, or PF of an earlier month, whose amounts the server knows. */
export type MoneyKind = AmountKind | 'PF_MISSED';
/** The salary of the month is made as usual, and not paid until somebody releases it. */
export type HoldKind = 'HOLD';

export type PayInput = {
  id: string;
  /** LEAVE_OUT: the person is not in the monthly run. It has neither an amount nor a number. */
  kind: NumberKind | MoneyKind | RunNumberKind | 'LEAVE_OUT' | HoldKind;
  component: { id: string; name: string } | null;
  /** One of the two, by the kind; with PF of an earlier month, a hold and leaving out none. */
  amount: string | null;
  number: string | null;
  /** Only with PF of an earlier month. The reference: only when the employee pays. */
  missedMonth?: string | null;
  paidBy?: PfMissedPayer | null;
  consentReference?: string | null;
  /** Null: why somebody is left out, or why a salary is held, is only for the Owner and HR. */
  reason: string | null;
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
  /** Finished months for which PF is missing, with the share of each side. */
  missedPf?: MissedPf[];
  /** How far the month of this person is. NOT_PAID: its run is finished without them. An older server leaves it out. */
  state?: 'OPEN' | 'NOT_PAID' | 'IN_REVIEW' | 'APPROVED';
  /** Whether a number was typed after the approval. */
  changedAfter?: boolean;
  /** The last working day of somebody who has left. Null: they work here. */
  lastDay?: string | null;
  /** Whether a month of somebody who has left still goes into a monthly run. Only sent with a last day. */
  inMonthlyRun?: boolean;
  /** Too much was paid, and no run takes it back. Only the Owner is told, and only for a month of their own run. */
  collectOutside?: string | null;
  /** The days as they were closed, in place of the numbers above. Null, or left out by an older server: HR types them. */
  closed?: ClosedDays | null;
  /** Only with maternity leave in a month whose days come from attendance, and for whoever decides. `paidBy` null: nobody has said it. */
  maternity?: { paidBy: 'COMPANY' | 'ESI' | null; version: number } | null;
};
/** `untimedDays`: working days before attendance began, of which HR types the hours and the unpaid days. */
export type ClosedDays = { openDays: number; untimedDays: number; unpaidDays: number; missedMinutes: number; normalMinutes: number; permissionMinutes: number; extraMinutes: number; holidaysWorked: number; isAbsent: boolean };
export type MissedPf = { month: string; employee: string; company: string };
/** What is typed for one person of a leaver or an extra run, and counts in this run alone. */
export type RunTyped = {
  employeeId: string;
  takes: (RunNumberKind | MoneyKind)[];
  inputs: PayInput[];
  /**
   * Null in an extra run. `left`: the days by the leave here; null when it is not in use. `months`: in which the days worked count.
   * `before`: those whose pay has to be typed; null: none.
   */
  leave: { /** False: an earlier leaver run has asked, and more can still be typed. */ isAsked?: boolean; left: string | null; months: { from: string; to: string }; before: { from: string; to: string } | null } | null;
};
/** `run`: only when a leaver or an extra run was asked for. `months`: those that it can pay. */
export type PayInputs = { month: string; daysFrom?: 'TYPED' | 'ATTENDANCE' | null; people: InputPerson[]; run?: { months: string[]; people: RunTyped[] } };

type NewInput = { employeeId: string; month: string; reason: string; /** Made once, so that sending it twice adds it once. */ key: string };
export type NewNumber = NewInput & { kind: NumberKind; number: string; /** The id of the number that the window showed; null: it showed none. */ replaces: string | null };
export type NewAmount = NewInput & { kind: AmountKind; componentId?: string; amount: string; /** Counts in this run alone. */ runId?: string };
export type NewRunNumber = NewInput & { runId: string; kind: RunNumberKind; number?: string; amount?: string; replaces: string | null };
export type NewLeaveOut = NewInput & { kind: 'LEAVE_OUT' };
export type NewMissedPf = NewInput & { kind: 'PF_MISSED'; missedMonth: string; paidBy: PfMissedPayer; consentReference: string | null };
export type NewHold = NewInput & { kind: HoldKind };

const PATH = '/payroll/inputs';

/**
 * Null while the new payroll is not switched on for the company, or the server does not know it. `ownerOnly`: the people of the Owner's
 * own run. `runId`: a leaver or an extra run, for a month of it and its people alone.
 */
export function usePayInputs(month: string, ownerOnly = false, runId = '') {
  const query = useQuery({
    // Under "payroll", so the lock of the HR pages takes it away too.
    queryKey: ['payroll', 'inputs', month, ownerOnly, runId],
    queryFn: async () => {
      try {
        return apiData(await api.get(PATH, { params: { month, ...(ownerOnly && { ownerOnly: true }), ...(runId && { runId }) } })) as PayInputs;
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
  });
  // A failed refresh keeps the page, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

export type PayInputsQuery = ReturnType<typeof usePayInputs>;

const send = async (input: NewNumber | NewAmount | NewMissedPf | NewLeaveOut | NewHold | NewRunNumber) => apiData(await api.post(PATH, input)) as PayInput;
const takeOut = (id: string) => api.delete(`${PATH}/${id}`);

/** Loads everything again, also after a refusal, which often means that somebody else was faster. The window waits for it. */
function usePayInputMutation<Input, Answer>(mutationFn: (input: Input) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn, onSettled: () => Promise.all([['payroll'], ['hr-history']].map((queryKey) => qc.invalidateQueries({ queryKey }))) });
}

export const useAddPayInput = () => usePayInputMutation((input: NewAmount | NewMissedPf | NewLeaveOut | NewHold) => send(input));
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

/** The same for the numbers of a leaver run. */
export const useSaveRunNumbers = () =>
  usePayInputMutation(async (inputs: NewRunNumber[]) => {
    const saved: PayInput[] = [];
    for (const input of inputs) {
      try {
        saved.push(await send(input));
      } catch (error: unknown) {
        return { saved, refused: { kind: input.kind, error } };
      }
    }
    return { saved, refused: null };
  });

/** Who pays while somebody is on maternity leave. */
export const useSetMaternity = (employeeId: string) =>
  usePayInputMutation((answer: { version: number; paidBy: 'COMPANY' | 'ESI' }) => api.post(`/payroll/employees/${employeeId}/maternity`, answer));

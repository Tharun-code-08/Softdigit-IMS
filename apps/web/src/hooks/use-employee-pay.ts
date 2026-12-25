import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { StructureLine } from './use-payroll';

/**
 * What a person is paid with the new payroll, and who is in PF and in ESI. Months are YYYY-MM and days YYYY-MM-DD, in the
 * company's time zone. A page asks only once `usePaySetup` has said that the new payroll is switched on.
 */
export type PfKind = 'PF_AND_PENSION' | 'PF_ONLY' | 'OUT';
export type EsiKind = 'IN' | 'UNTIL_PERIOD_END' | 'OUT';
/** What a side pays PF on: at most the limit of the law, or all of the pay that counts. */
export type PfBase = 'CEILING' | 'FULL_PAY';

/** The first month that needs a decision. `cover` null: the server cannot propose anything, so somebody has to say it. */
export type OpenCover<Kind> = { month: string; cover: Kind | null; until: string | null; why: string };
/** From its month on until the next one; the first one also holds before it. */
type Decision<Kind> = { month: string; state: 'PAST' | 'CURRENT' | 'COMING'; cover: Kind; reason: string | null };
export type PfDecision = Decision<PfKind> & { employeeOn: PfBase; employerOn: PfBase; by: string; at: string };
/** `until`: exactly with UNTIL_PERIOD_END. */
export type EsiDecision = Decision<EsiKind> & { until: string | null; by: string | null; at: string | null };

export type PayLine = StructureLine & {
  unit: 'AMOUNT' | 'PERCENT';
  /** The name of the part that it is a percentage of. */
  percentOf: string | null;
  /** What a percentage comes to; null when its other part is not paid then. */
  inRupees: string | null;
  reason: string | null;
  by: string | null;
};

/**
 * For everybody but the Owner and HR `version` is 0, and `facts`, each `open` and each reason of a decision are null. ESI is only
 * in or out for them, as it is this month whatever month is asked for, without who decided it and when.
 */
export type EmployeePay = {
  /** One for every decision and fact of the person. */
  version: number;
  /** Whether this person decides here about PF, ESI and the facts. Setting pay needs less. */
  canChange: boolean;
  payType: 'MONTHLY' | 'HOURLY';
  /** From this month on the new payroll makes the runs; null: it has not been started. */
  firstMonth: string | null;
  lines: PayLine[];
  /** The pay of a whole month as it is on `day`. Null without pay, and while a part has no kind. */
  wholeMonth: { day: string; pay: string; wages: string | null } | null;
  withoutKind: string[];
  /** Null: the company is not registered. Decisions come newest first. */
  pf: { covers: PfDecision[]; open: OpenCover<PfKind> | null } | null;
  esi: { covers: EsiDecision[]; open: OpenCover<EsiKind> | null } | null;
  facts: { disabilityFrom: string | null; notPaidFrom: string | null; notPaidReason: string | null } | null;
};

export type CoverPerson = {
  employee: { id: string; name: string; employeeCode: string };
  version: number;
  mayDecide: boolean;
  pay: string | null;
  wages: string | null;
  pf: { now: PfKind | null; open: OpenCover<PfKind> | null } | null;
  esi: { now: EsiKind | null; until: string | null; open: OpenCover<EsiKind> | null } | null;
};
/** `open`: how many people wait for a decision; 0 also for whoever is not told about them. */
export type Covers = { month: string; people: CoverPerson[]; open: number };

/** Under "payroll", so the lock of the HR pages takes it away too. */
const KEY = ['payroll'] as const;
/** What is proposed also depends on the job, the birthday and the setup, so each page asks again. The parts of one page ask together. */
const staleTime = 2_000;

/** `month`: the one from which on HR is asked, or ''. Only before the start. */
export function useEmployeePay(employeeId: string, month: string) {
  const query = useQuery({
    queryKey: [...KEY, 'pay', employeeId, month],
    queryFn: async () => apiData(await api.get(`/payroll/employees/${employeeId}/pay`, { params: month ? { month } : undefined })) as EmployeePay,
    staleTime,
  });
  // A failed refresh keeps the page, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

export function useCovers({ month, onlyOpen }: { month: string; onlyOpen: boolean }, enabled = true) {
  const query = useQuery({
    queryKey: [...KEY, 'covers', month, onlyOpen],
    queryFn: async () => apiData(await api.get('/payroll/covers', { params: { ...(month && { month }), ...(onlyOpen && { show: 'open' }) } })) as Covers,
    enabled,
    staleTime,
  });
  return { ...query, isError: query.isLoadingError };
}

/**
 * Loads everything again, also after a refusal: somebody else may have been faster. The window waits for it, because every
 * change raises the version that the next one sends. The answer itself is not kept: it is not about the month of the page.
 */
function usePayMutation<Input, Answer>(mutationFn: (input: Input) => Promise<Answer>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn,
    onSettled: () => Promise.all([KEY, ['employees'], ['hr-history']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

type WithVersion<T> = T & { version: number };

export const useSetPf = (employeeId: string) =>
  usePayMutation((decision: WithVersion<{ month: string; cover: PfKind; employeeOn: PfBase; employerOn: PfBase; reason: string | null }>) => api.post(`/payroll/employees/${employeeId}/pf`, decision));

export const useSetEsi = (employeeId: string) =>
  usePayMutation((decision: WithVersion<{ month: string; cover: EsiKind; reason: string | null }>) => api.post(`/payroll/employees/${employeeId}/esi`, decision));

export const useSetPayFacts = (employeeId: string) =>
  usePayMutation((facts: WithVersion<NonNullable<EmployeePay['facts']>>) => api.post(`/payroll/employees/${employeeId}/statutory`, facts));

/** The proposals of one person as they were shown. Null: nothing to accept. */
export type AcceptedPerson = WithVersion<{ employeeId: string; pf: { month: string; cover: PfKind } | null; esi: { month: string; cover: EsiKind } | null }>;
/** 200 does not mean that it was done: `left` has everybody who was not saved, with the reason. */
export type CoversAccepted = { saved: number; left: { employeeId: string; text: string }[] };
/** The server takes so many people at once. */
const AT_ONCE = 200;

/** `failure`: what stopped it after the first people had been saved. */
export const useAcceptCovers = () =>
  usePayMutation(async (people: AcceptedPerson[]): Promise<CoversAccepted & { failure?: unknown }> => {
    const done: CoversAccepted = { saved: 0, left: [] };
    for (let from = 0; from < people.length; from += AT_ONCE) {
      try {
        const { saved, left } = apiData(await api.post('/payroll/covers/accept', { people: people.slice(from, from + AT_ONCE) })) as CoversAccepted;
        done.saved += saved;
        done.left.push(...left);
      } catch (failure: unknown) {
        if (from === 0) throw failure;
        return { ...done, failure };
      }
    }
    return done;
  });

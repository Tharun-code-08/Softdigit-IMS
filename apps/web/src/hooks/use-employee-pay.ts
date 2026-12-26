import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import type { PayChange } from './use-pay-changes';
import type { StructureLine } from './use-payroll';

/**
 * What a person is paid with the new payroll, and who is in PF and in ESI. Months are YYYY-MM and days YYYY-MM-DD, in the
 * company's time zone. A page asks only once `usePaySetup` has said that the new payroll is switched on.
 */
export type PfKind = 'PF_AND_PENSION' | 'PF_ONLY' | 'OUT';
export type EsiKind = 'IN' | 'UNTIL_PERIOD_END' | 'OUT';
/** What a side pays PF on: at most the limit of the law, or all of the pay that counts. */
export type PfBase = 'CEILING' | 'FULL_PAY';

/**
 * The first month that needs a decision. `cover` null: the server cannot propose anything, so somebody has to say it.
 * `asksBefore`: then its question is whether the person was in before.
 */
export type OpenCover<Kind> = { month: string; cover: Kind | null; until: string | null; why: string; asksBefore: boolean };
/** From its month on until the next one; the first one also holds before it. */
type Decision<Kind> = { month: string; state: 'PAST' | 'CURRENT' | 'COMING'; cover: Kind; reason: string | null; by: string; at: string };
export type PfDecision = Decision<PfKind> & { employeeOn: PfBase; employerOn: PfBase };
/** `until`: exactly with UNTIL_PERIOD_END. */
export type EsiDecision = Decision<EsiKind> & { until: string | null };

export type PayLine = StructureLine & {
  unit: 'AMOUNT' | 'PERCENT';
  /** The name of the part that it is a percentage of. */
  percentOf: string | null;
  /** What a percentage comes to; null when its other part is not paid then. */
  inRupees: string | null;
  reason: string | null;
  by: string | null;
};

/** What somebody has to do about professional tax first. PLACE: on Pay setup. NOT_SAID: say on the page of the opening totals what was taken. */
export type OpenTax = 'PLACE' | 'JOINED_LATER' | 'NO_INCOME' | 'CONFIRM' | 'NOT_SAID';
/** `halfYear`: its first day, 1 April or 1 October. Amounts are whole rupees, `taken` is text. */
export type HalfYearTax = {
  halfYear: string;
  /** The month whose pay it is taken from, unless it was moved to `notBefore`. Null: none any more. */
  dueWith: string | null;
  /** The month whose pay takes the next of it, or would once it is decided. Null: nothing more is taken. */
  takenWith: string | null;
  place: string | null;
  income: number | null;
  /** Null: somebody has to say it. */
  amount: number | null;
  /** Where HR has to confirm it. */
  proposal: number | null;
  /** Whether somebody picked the amount. */
  chosen: boolean;
  open: OpenTax | null;
  why: string;
  /** The page where something else than a choice is missing. */
  link: string | null;
  /** Null: nobody has said, or it is not told. */
  taken: string | null;
  laterMonths: string[];
  notBefore: string | null;
  /** Whether taking the choice back changes something. */
  canTakeBack: boolean;
  /** An amount that somebody chose and that does not count any more. */
  outdated: number | null;
  reason: string | null;
  /** Null: nobody has decided. */
  by: string | null;
  at: string | null;
  /** By the income of half a year. `upTo` null: above the last limit. */
  amounts: { upTo: number | null; amount: number }[];
  /** Only for the Owner, who alone decides about it: a rest is taken only once the Owner chooses the amount. */
  settled?: boolean;
  /** Only for the Owner: what the own runs took, also while the pay is hidden. */
  ownTook?: string;
};
export type EmployeeTax = { free: boolean; halfYears: HalfYearTax[] };

/** For everybody but the Owner and HR `version` is 0, and `facts`, `esi`, each `open` and each reason of a decision are null. */
export type EmployeePay = {
  /** One for every decision and fact of the person. */
  version: number;
  /** Whether this person decides here about PF, ESI and the facts. Setting pay needs less. */
  canChange: boolean;
  payType: 'MONTHLY' | 'HOURLY';
  /** From this month on the new payroll makes the runs; null: it has not been started. */
  firstMonth: string | null;
  lines: PayLine[];
  /** The pay of a whole month as it is on `day`. Null without pay, and while a part has no kind. `hours`: of how many, for pay per hour. */
  wholeMonth: { day: string; pay: string; wages: string | null; hours: number | null } | null;
  withoutKind: string[];
  /** Null: the company is not registered. Decisions come newest first. */
  pf: { covers: PfDecision[]; open: OpenCover<PfKind> | null } | null;
  esi: { covers: EsiDecision[]; open: OpenCover<EsiKind> | null } | null;
  /** False for everybody but the Owner and HR: nobody else is told anything about ESI of a person. */
  tellsEsi: boolean;
  facts: { disabilityFrom: string | null; notPaidFrom: string | null; notPaidReason: string | null; /** An older server leaves it out. */ ptFreeReason?: string | null } | null;
  /** Professional tax, newest half-year first. Null for everybody but the Owner and HR; an older server leaves it out. */
  tax?: EmployeeTax | null;
  /** Whether a change of pay by this person waits for the Owner. An older server leaves out both. */
  waits?: boolean;
  /** What waits, and what the Owner refused in the last 30 days, newest first. */
  changes?: PayChange[];
};

export type CoverPerson = {
  employee: { id: string; name: string; employeeCode: string };
  version: number;
  mayDecide: boolean;
  /** Only for the Owner, about somebody whose pay they have hidden: no run of HR holds this person. */
  isPayHidden?: true;
  pay: string | null;
  wages: string | null;
  hours: number | null;
  pf: { now: PfKind | null; open: OpenCover<PfKind> | null } | null;
  esi: { now: EsiKind | null; until: string | null; open: OpenCover<EsiKind> | null } | null;
  /**
   * The half-year whose professional tax somebody has to decide about. `amount`: what can be accepted; null: nothing. `notBefore`: a
   * later month that stays then. `link`: where it is put right; null: on the tab Salary. `asksOwner`:
   * only the Owner chooses it, and somebody else reads this. An older server leaves it out.
   */
  tax?: { halfYear: string; open: OpenTax; amount: number | null; notBefore: string | null; why: string; link: string | null; asksOwner?: boolean } | null;
};
/** `open`: how many people wait for a decision; 0 also for whoever is not told about them. `tellsEsi`: as on the page of a person. */
export type Covers = { month: string; people: CoverPerson[]; open: number; tellsEsi: boolean };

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

/** `month`: the one that the page is about, only before the start. With neither an amount nor a month the choice goes. */
export const useSetTax = (employeeId: string) =>
  usePayMutation((choice: WithVersion<{ halfYear: string; amount: number | null; notBefore: string | null; reason: string | null; confirmsRest?: true; month?: string }>) => api.post(`/payroll/employees/${employeeId}/pt`, choice));

export const useSetPayFacts = (employeeId: string) =>
  usePayMutation((facts: WithVersion<NonNullable<EmployeePay['facts']>>) => api.post(`/payroll/employees/${employeeId}/statutory`, facts));

/** The proposals of one person as they were shown. Null: nothing to accept. */
export type AcceptedPerson = WithVersion<{ employeeId: string; pf: { month: string; cover: PfKind } | null; esi: { month: string; cover: EsiKind; until: string | null } | null; tax?: { halfYear: string; amount: number; month?: string } }>;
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

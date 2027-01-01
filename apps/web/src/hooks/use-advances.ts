import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';

/**
 * What people owe the company: advances, pay that was too much, and deductions that did not fit. Months are YYYY-MM and days
 * YYYY-MM-DD, amounts travel as texts. The server leaves out whoever this person may not know of, without a number.
 */
export type OwedKind = 'ADVANCE' | 'OVERPAID' | 'OTHER';
export type PaidBackHow = 'CASH' | 'BANK' | 'UPI' | 'CHEQUE';
export type OwedMove = {
  /** Of something paid back or given up, which can be taken back. Null: a run took it. */
  id: string | null;
  what: 'TAKEN' | 'PAID_BACK' | 'GIVEN_UP' | 'MISTAKE';
  amount: string;
  day: string | null;
  /** The month of the payslip that took it. */
  month: string | null;
  /** Null for a run that this person may not open. `ownerOnly`: the Owner's own, which nobody else is ever told of. `isApproved`: false while it is in review. An older server leaves it out. */
  run: { id: string; month: string; ownerOnly?: boolean; isApproved?: boolean } | null;
  how: string | null;
  reference: string | null;
  reason: string | null;
  by: string | null;
  takenBack: { by: string; at: string; reason: string } | null;
};
export type Owed = {
  id: string;
  employee: { id: string; name: string; employeeCode: string };
  kind: OwedKind;
  /** The month in which it came up. Null for an advance. */
  month: string | null;
  /** The part of the pay. Only with OTHER. */
  part: string | null;
  givenOn: string | null;
  /** Given before the new payroll. `amount` is then what was open at its start. */
  fromBefore: boolean;
  amount: string;
  taken: string;
  paidBack: string;
  givenUp: string;
  left: string;
  /** The plan of an advance. */
  monthlyCut: string | null;
  firstCut: string | null;
  nextCut: string | null;
  skipped: string[];
  canSkip: string[];
  reason: string | null;
  version: number;
  mayChange: boolean;
  /** The last working day of somebody who has left. Null: they work here. */
  lastDay?: string | null;
  /** Whether a month of somebody who has left still goes into a monthly run. Only sent with a last day. */
  inMonthlyRun?: boolean;
  /** Something is left, and no run takes it by itself any more. An older server leaves it out. */
  noRun?: boolean;
  moves: OwedMove[];
};
/** `most`: the highest new advance. `mostCut`: the highest cut in a month. `cuts`: at most so many. `firstCuts`: the months to choose from. */
export type AdvanceLimits = { fullMonth: string; open: string; most: string; mostCut: string; cuts: number; firstCuts: string[]; /** An advance of the day makes an entry in the books. An older server leaves it out. */ inBooks?: boolean };

const PATH = '/payroll/advances';
/** Under "payroll", so the lock of the HR pages takes it away too. */
const KEY = ['payroll', 'advances'] as const;

/** Open ones first, by name. Null while the new payroll is switched off, or the server does not know the address. */
export function useAdvances(show: 'open' | 'all', enabled = true) {
  const query = useQuery({
    queryKey: [...KEY, show],
    queryFn: async () => {
      try {
        return apiData(await api.get(PATH, { params: { show } })) as Owed[];
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
    enabled,
    staleTime: 2_000,
  });
  // A failed refresh keeps the list, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

/** Always of now: another advance or a raise changes them. The months to choose from go by the day on which it was given. */
export function useAdvanceLimits(employeeId: string, givenOn: string) {
  const query = useQuery({
    queryKey: [...KEY, 'limits', employeeId, givenOn],
    queryFn: async () => apiData(await api.get(`${PATH}/limits`, { params: { employeeId, givenOn } })) as AdvanceLimits,
    // While a year is typed, the field gives days such as in the year 20.
    enabled: !!employeeId && givenOn >= '2000-01-01',
    // Those of the same person stay until the ones for another day are there.
    placeholderData: (before, { queryKey } = {} as never) => (queryKey?.[3] === employeeId ? before : undefined),
    staleTime: 0,
    // A refusal says why there are none, and asking again changes nothing.
    retry: false,
  });
  // A failed refresh keeps them, so that what got no answer can be sent again from the same window.
  return { ...query, isError: query.isLoadingError };
}

/** Loads again also after a refusal: a run or somebody else may have been faster. The window waits for it. */
function useOwedMutation<Input>(send: (input: Input) => Promise<{ data?: unknown }>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Input) => apiData(await send(input)) as Owed,
    onSettled: () => Promise.all([['payroll'], ['hr-history']].map((queryKey) => qc.invalidateQueries({ queryKey }))),
  });
}

/** Made once, so that sending it twice does it once. */
type WithKey = { key: string };
/** The bank or cash account of the books, for a day on which they are in use. */
type WithAccount = WithKey & { booksAccountId?: string };
export type NewAdvance = WithAccount & { employeeId: string; amount: string; givenOn: string; monthlyCut: string; firstCut: string; reason: string };

export const useGiveAdvance = () => useOwedMutation((advance: NewAdvance) => api.post(PATH, advance));
export const useChangeAdvance = (id: string) =>
  useOwedMutation((plan: { monthlyCut: string; skipped: string[]; reason: string; version: number }) => api.patch(`${PATH}/${id}`, plan));
export const usePayBack = (id: string) =>
  useOwedMutation((payment: WithAccount & { amount: string; paidOn: string; how: PaidBackHow; reference: string | null }) => api.post(`${PATH}/${id}/paid-back`, payment));
export const useCloseOwed = (id: string) =>
  useOwedMutation((closing: WithKey & { as: 'GIVEN_UP' | 'MISTAKE'; reason: string; /** The amount that was shown. Only with GIVEN_UP. */ left?: string }) => api.post(`${PATH}/${id}/close`, closing));
export const useTakeBackPayment = (id: string) =>
  useOwedMutation(({ paymentId, reason }: { paymentId: string; reason: string }) => api.post(`${PATH}/${id}/paid-back/${paymentId}/take-back`, { reason }));

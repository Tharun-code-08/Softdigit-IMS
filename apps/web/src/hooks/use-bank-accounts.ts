import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { getApiErrorCode } from '@/lib/api-error';
import { isOff } from './use-employee-job';
import type { PayChange } from './use-pay-changes';
import { usePaySetup } from './use-pay-setup';

/** Where the salary of a person can go, each from a day on. Days are YYYY-MM-DD, in the company's time zone. */

/** A person can have both at the same time, so each has lines of its own. */
export type AccountWay = 'BANK' | 'UPI';
export type AccountLine = {
  id: string;
  way: AccountWay;
  /** For each way at most one is CURRENT. */
  state: 'CURRENT' | 'COMING' | 'PAST';
  /** Null: it was there before accounts had a first day. */
  from: string | null;
  /** Null here and in the next three: there is none from that day. */
  holder: string | null;
  /** Only the end of the number, as in •••• 6789. */
  account: string | null;
  ifsc: string | null;
  upi: string | null;
  /** Null: taken over from the record of the person. */
  by: string | null;
  /** A moment, not a day. */
  at: string;
};
export type BankAccounts = {
  /** That of the person. Goes with every change, so that nobody writes over what somebody else has saved in the meantime. */
  version: number;
  /** False without the right, and on one's own record. */
  canChange: boolean;
  /** Whether the person has said yes to the bank text of the privacy notice. While it is missing, an account can only be ended or taken back. */
  yes: 'NOT_NEEDED' | 'GIVEN' | 'MISSING';
  /** Newest first. */
  lines: AccountLine[];
  /** Whether a change by this person waits for the Owner. An older server leaves out both. */
  waits?: boolean;
  /** What waits, and what the Owner refused in the last 30 days, newest first. */
  changes?: PayChange[];
  /** Only after saving what counts already: a change that was waiting was taken back with it. */
  takenBack?: true;
};

/** Under "payroll", so the lock of the HR pages takes it away too. */
const KEY = ['payroll', 'accounts'] as const;

/**
 * Null in a company without the new payroll, and while the server does not know the address. Then the accounts are in the
 * record of the person alone. Needs `payroll:read` and `employee:private`.
 */
export function useBankAccounts(employeeId: string, enabled: boolean) {
  const hasNewPayroll = !!usePaySetup('', enabled).data;
  const query = useQuery({
    queryKey: [...KEY, employeeId],
    queryFn: async () => {
      try {
        return apiData(await api.get(`/payroll/employees/${employeeId}/bank-accounts`)) as BankAccounts;
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
    enabled: enabled && hasNewPayroll && !!employeeId,
    // The yes of the person is recorded on another tab.
    staleTime: 2_000,
  });
  // A failed refresh keeps the card, with the window that is open on it.
  return { ...query, isError: query.isLoadingError };
}

/** Loads again also after a refusal. The window waits for it: the record and the accounts belong together, and the next window sends the new version. */
function useAccountMutation<Input>(send: (input: Input) => Promise<{ data: unknown }>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: Input) => apiData(await send(input)) as BankAccounts,
    // What was sent has the full number in it.
    gcTime: 0,
    onSettled: () => Promise.all(['payroll', 'employees', 'hr-history', 'hr-notice', 'hr-home'].map((root) => qc.invalidateQueries({ queryKey: [root] }))),
  });
}

/** BANK with holder, account and ifsc, or UPI with upi; the server refuses the fields of the other way. Null in all of them: none from that day. */
export type NewAccount = { way: AccountWay; from: string; version: number } & Partial<Record<'holder' | 'account' | 'ifsc' | 'upi', string | null>>;

/** The version of the answer stays the same when nothing was different, and when the change waits. */
export const useEnterAccount = (employeeId: string) => useAccountMutation((account: NewAccount) => api.post(`/payroll/employees/${employeeId}/bank-accounts`, account));

export const useTakeBackAccount = (employeeId: string) =>
  useAccountMutation(({ id, version }: { id: string; version: number }) => api.delete(`/payroll/employees/${employeeId}/bank-accounts/${id}`, { params: { version } }));

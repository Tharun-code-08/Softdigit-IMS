import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { getApiErrorCode } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';
import { isOff } from './use-employee-job';
import { type InBooks, usePaymentMutation } from './use-run-payments';

/** Paying salaries from the company's own bank. Only the Owner is offered any of it. */

export type BankChoice = { code: string; name: string; /** False: no connection to it exists yet. */ isReady: boolean };
export type BankConnection = { bank: string; name: string; isOn: boolean; accountEnding: string; ifsc: string; monthlyLimit: string; testedAt: string | null };
export type BankSettings = { banks: BankChoice[]; connection: BankConnection | null };
/** `firstTime`: the open payments whose account was never paid from here. */
export type RunBank = { name: string; mayPay: boolean; firstTime: string[] };

const KEY = ['payroll', 'bank'] as const;

/** Null while it is switched off for the company, or for a server from before it. */
export function useBankSettings(enabled: boolean) {
  const query = useQuery({
    queryKey: KEY,
    queryFn: async () => {
      try {
        const settings = apiData(await api.get('/payroll/bank-connection')) as BankSettings;
        return settings?.banks ? settings : null;
      } catch (error: unknown) {
        if (getApiErrorCode(error) === 'PAYROLL_OFF' || isOff(error)) return null;
        throw error;
      }
    },
    enabled,
  });
  return { ...query, isError: query.isLoadingError };
}

/** Null: nothing of the bank on the page of this run. */
export function useRunBank(runId: string, enabled: boolean) {
  const { data } = useQuery({
    queryKey: ['payroll', 'runs', runId, 'bank'],
    // Without an answer the page stands as it did before there were banks.
    queryFn: async () => (apiData(await api.get(`/payroll/runs/${runId}/bank-release`)) as { bank?: RunBank | null } | null)?.bank ?? null,
    enabled,
    staleTime: 0,
    retry: false,
  });
  return data ?? null;
}

export type NewBankConnection = { bank: string; account?: string; ifsc: string; monthlyLimit: string; isOn: boolean };
export function useSaveBankConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (sent: NewBankConnection) => apiData(await api.put('/payroll/bank-connection', sent)) as BankSettings,
    // The number of the account stays in no cache.
    gcTime: 0,
    retry: false,
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export function useTestBankConnection() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async () => apiData(await api.post('/payroll/bank-connection/test', {})) as { ok: boolean; message: string },
    retry: false,
    onSettled: () => qc.invalidateQueries({ queryKey: KEY }),
  });
}

export type BankRelease = { payments: { id: string; bankAccountId: string }[]; expectedTotal: string; notPaidBy: string[]; firstTime: string[] } & InBooks;
export const useReleaseToBank = (runId: string) =>
  usePaymentMutation(async (sent: BankRelease) => apiData(await api.post(`/payroll/runs/${runId}/bank-release`, sent)) as { sent: number });

export type BankAnswer = { id: string; as: 'PAID' | 'NOT_PAID'; date: string; reference?: string; reason?: string };
export const useBankAnswer = () => usePaymentMutation(({ id, ...sent }: BankAnswer) => api.post(`/payroll/payments/${id}/bank-answer`, sent));

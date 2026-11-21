import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

/** What closing a fiscal year would move to equity, what stops it now, and its closings so far (6.3). */
export type YearClosing = {
  fiscalYear: { id: string; label: string; startDate: string; endDate: string; isClosed: boolean };
  ended: boolean;
  blockers: string[];
  closingAccount: { id: string; code: string; name: string } | null;
  income: string;
  expense: string;
  netProfit: string;
  accounts: { accountId: string; code: string; name: string; rootType: 'INCOME' | 'EXPENSE'; amount: string }[];
  history: {
    id: string;
    sequence: number;
    status: 'POSTED' | 'REVERSED';
    netProfit: string;
    closingAccount: { id: string; code: string; name: string };
    voucherId: string | null;
    remarks: string | null;
    closedAt: string;
    reopenedAt: string | null;
    reopenReason: string | null;
  }[];
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useYearClosing(fiscalYearId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'year-closing', tenant, fiscalYearId],
    queryFn: async () => unwrap<YearClosing>(await api.get(`/accounting/fiscal-years/${fiscalYearId}/closing`)),
    enabled: Boolean(fiscalYearId),
  });
}

function useYearEndMutation<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useCloseYear = () =>
  useYearEndMutation(async ({ id, ...input }: { id: string; closingAccountId?: string; remarks?: string }) => unwrap<YearClosing>(await api.post(`/accounting/fiscal-years/${id}/close`, input)));
export const useReopenYear = () => useYearEndMutation(async ({ id, reason }: { id: string; reason: string }) => unwrap<YearClosing>(await api.post(`/accounting/fiscal-years/${id}/reopen`, { reason })));
export const useLockThrough = () =>
  useYearEndMutation(async ({ periodId }: { periodId: string }) => unwrap<{ locked: number; through: string }>(await api.post('/accounting/periods/lock-through', { periodId })));

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

type Money = string | number;

/** One open foreign-currency document restated at the closing rate (accounting roadmap 6.2). */
export type RevaluationLine = {
  documentType: 'INVOICE' | 'SUPPLIER_BILL';
  documentId: string;
  documentNumber: string;
  partyType: 'CUSTOMER' | 'SUPPLIER';
  partyId: string;
  shopId: string;
  currency: string;
  /** In the document's currency. */
  openAmount: Money;
  documentRate: Money;
  closingRate: Money;
  /** In the base currency: carried at, worth at the closing rate, and the difference (positive raises the balance). */
  carryingValue: Money;
  revaluedValue: Money;
  difference: Money;
};

export type RevaluationPreview = {
  date: string;
  baseCurrency: string;
  lines: RevaluationLine[];
  totals: { gain: Money; loss: Money; net: Money };
  /** Currencies without a usable rate on the date. */
  problems: string[];
  /** A revaluation already posted on the date. */
  existingId: string | null;
};

export type FxRevaluation = {
  id: string;
  revaluationDate: string;
  status: 'POSTED' | 'CANCELLED';
  totalGain: Money;
  totalLoss: Money;
  remarks: string | null;
  createdAt: string;
  cancelledAt: string | null;
  cancelReason: string | null;
  _count?: { lines: number };
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useFxRevaluations() {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'fx-revaluations', tenant],
    queryFn: async () => unwrap<FxRevaluation[]>(await api.get('/accounting/fx-revaluations')),
  });
}

/** What revaluing on a date would post (nothing saved); asked only once a date is chosen. */
export function useFxRevaluationPreview(date: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'fx-revaluation-preview', tenant, date],
    queryFn: async () => unwrap<RevaluationPreview>(await api.post('/accounting/fx-revaluations/preview', { date })),
    enabled: Boolean(date),
    retry: false,
  });
}

function useRevaluationMutation<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const usePostFxRevaluation = () =>
  useRevaluationMutation(async (input: { date: string; remarks?: string }) => unwrap<FxRevaluation>(await api.post('/accounting/fx-revaluations', input)));
export const useCancelFxRevaluation = () =>
  useRevaluationMutation(async ({ id, reason }: { id: string; reason: string }) => unwrap<FxRevaluation>(await api.post(`/accounting/fx-revaluations/${id}/cancel`, { reason })));

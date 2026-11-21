import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

type Money = string | number;

/** A deferral (accounting roadmap 6.4): one document line recognized month by month over its service period. */
export type DeferredSchedule = {
  id: string;
  kind: 'REVENUE' | 'EXPENSE';
  documentType: 'INVOICE' | 'SUPPLIER_BILL';
  documentId: string;
  documentNumber: string;
  description: string;
  amount: Money;
  recognizedAmount: Money;
  remainingAmount: Money;
  startDate: string;
  endDate: string;
  status: 'ACTIVE' | 'COMPLETED' | 'CANCELLED';
  recognizeAccount: { code: string; name: string };
  deferredAccount: { code: string; name: string };
  /** The next month due, and why it could not post if it tried. */
  next: { periodEnd: string; amount: Money; note: string | null } | null;
};

export type ProcessResult = { posted: number; amount: string; failed: { documentNumber: string; periodEnd: string; reason: string }[] };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);

export function useDeferredSchedules(filter: { status?: DeferredSchedule['status']; kind?: DeferredSchedule['kind'] } = {}) {
  const tenant = useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
  return useQuery({
    queryKey: [...accountingKeys.all, 'deferred', tenant, filter.status ?? 'all', filter.kind ?? 'all'],
    queryFn: async () =>
      unwrap<DeferredSchedule[]>(await api.get('/accounting/deferred', { params: { ...(filter.status ? { status: filter.status } : {}), ...(filter.kind ? { kind: filter.kind } : {}) } })),
  });
}

/** Recognizes the months due by a date (default today), as the nightly job does. */
export function useProcessDeferred() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { upTo?: string }) => unwrap<ProcessResult>(await api.post('/accounting/deferred/process', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';

/** Account merge (accounting roadmap 8.2c). */
export type MergeReferences = Record<
  'assetCategories' | 'bankRules' | 'budgetLines' | 'deferredSchedules' | 'invoiceDiscountings' | 'modesOfPayment' | 'recurringJournalLines' | 'taxTemplateLines' | 'tdsSections' | 'statementRows',
  number
>;
export const REFERENCE_LABEL: Record<keyof MergeReferences, string> = {
  assetCategories: 'asset categories',
  bankRules: 'bank rules',
  budgetLines: 'budget lines',
  deferredSchedules: 'deferred schedules',
  invoiceDiscountings: 'invoice discountings',
  modesOfPayment: 'modes of payment',
  recurringJournalLines: 'recurring journal lines',
  taxTemplateLines: 'tax template lines',
  tdsSections: 'TDS sections',
  statementRows: 'custom statement rows',
};

type AccountRef = { id: string; code: string; name: string };
export type MergePreview = { source: AccountRef; target: AccountRef; mergeDate: string; balance: string; dimensions: number; references: MergeReferences; blockers: string[]; canMerge: boolean };
export type MergeRecord = { id: string; source: { code: string; name: string }; target: { code: string; name: string }; mergeDate: string; moved: { balance: string; references: MergeReferences }; reason: string; at: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export function useMergePreview(sourceAccountId: string | null, targetAccountId: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'merge-preview', tenant, sourceAccountId ?? '', targetAccountId ?? ''],
    queryFn: async () => unwrap<MergePreview>(await api.get('/accounting/account-merges/preview', { params: { sourceAccountId, targetAccountId } })),
    enabled: Boolean(sourceAccountId && targetAccountId),
    retry: false,
  });
}

export function useMergeHistory() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'account-merges', tenant], queryFn: async () => unwrap<MergeRecord[]>(await api.get('/accounting/account-merges')) });
}

export function useMergeAccounts() {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: async (input: { sourceAccountId: string; targetAccountId: string; reason: string }) => unwrap<{ id: string; balance: string }>(await api.post('/accounting/account-merges', input)),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

/** "3 bank rules, 1 budget line" — what a merge points at the new account; "nothing" when none. */
export function describeReferences(references: MergeReferences): string {
  const parts = (Object.keys(REFERENCE_LABEL) as (keyof MergeReferences)[]).filter((k) => references[k] > 0).map((k) => `${references[k]} ${REFERENCE_LABEL[k]}`);
  return parts.length ? parts.join(', ') : 'nothing';
}

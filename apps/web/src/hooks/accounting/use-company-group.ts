import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import type { StatementSection } from './use-financial-statements';

/** A company in a group (accounting roadmap 2, slice 10.2a). Its book currency is null until its books are set up. */
export type GroupCompany = { companyId: string; code: string; name: string; baseCurrency: string | null };
export type GroupMember = GroupCompany & { isParent: boolean; addedAt: string };
export type CompanyGroup = { id: string; name: string; baseCurrency: string | null; parent: GroupCompany; members: GroupMember[] };
/** The group this company owns, or the group of another company it is in. */
export type GroupState = { group: CompanyGroup | null; memberOf: { name: string; parent: { code: string; name: string } } | null };
/** One of the person's other companies; `reason` says why it cannot be added, null when it can. */
export type GroupCandidate = GroupCompany & { reason: string | null };

export type GroupColumn = { companyId: string | null; code: string | null; label: string };
export type UnmatchedAccount = { companyId: string; companyCode: string; accountId: string; code: string; name: string };
type GroupHeader = {
  group: { id: string; name: string; baseCurrency: string };
  from: string;
  to: string;
  companies: GroupCompany[];
  unmatched: UnmatchedAccount[];
  eliminations: boolean;
};
export type GroupTrialBalance = GroupHeader & {
  rows: { accountId: string; code: string; name: string; rootType: string; opening: Sides; period: Sides; closing: Sides }[];
  totals: { opening: Sides; period: Sides; closing: Sides };
  balanced: boolean;
};
type Sides = { debit: string; credit: string };
export type GroupProfitAndLoss = GroupHeader & { columns: GroupColumn[]; income: StatementSection; expense: StatementSection; netProfit: string[] };
export type GroupBalanceSheet = GroupHeader & {
  columns: GroupColumn[];
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  provisionalProfit: string[];
  totalLiabilitiesAndEquity: string[];
  difference: string[];
};
export type GroupReportKind = 'trial-balance' | 'profit-and-loss' | 'balance-sheet';

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');

export function useCompanyGroup() {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'company-group', tenant],
    queryFn: async () => unwrap<GroupState>(await api.get('/accounting/group')),
  });
}

export function useGroupCandidates(enabled: boolean) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'company-group-candidates', tenant],
    queryFn: async () => unwrap<GroupCandidate[]>(await api.get('/accounting/group/candidates')),
    enabled,
  });
}

function useWrite<A>(fn: (args: A) => Promise<GroupState>) {
  const qc = useQueryClient();
  // Group reports, the group and its candidates all change together.
  return useMutation({ mutationFn: fn, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useCreateCompanyGroup = () => useWrite(async (name: string) => unwrap<GroupState>(await api.post('/accounting/group', { name })));
export const useRenameCompanyGroup = () => useWrite(async (name: string) => unwrap<GroupState>(await api.patch('/accounting/group', { name })));
export const useDeleteCompanyGroup = () => useWrite(async (_: void) => unwrap<GroupState>(await api.delete('/accounting/group')));
export const useAddGroupMember = () => useWrite(async (companyId: string) => unwrap<GroupState>(await api.post('/accounting/group/members', { companyId })));
export const useRemoveGroupMember = () => useWrite(async (companyId: string) => unwrap<GroupState>(await api.delete(`/accounting/group/members/${companyId}`)));

export function useGroupReport<T>(kind: GroupReportKind, range: { from: string; to: string }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'group-report', kind, tenant, range],
    queryFn: async () => unwrap<T>(await api.get(`/accounting/group/reports/${kind}`, { params: { from: range.from || undefined, to: range.to || undefined } })),
    retry: false,
  });
}

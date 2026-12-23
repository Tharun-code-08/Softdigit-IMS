import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import type { StatementSection } from './use-financial-statements';
import { editIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** A company in a group (accounting roadmap 2, slice 10.2a). Its book currency is null until its books are set up. */
export type GroupCompany = { companyId: string; code: string; name: string; baseCurrency: string | null };
export type GroupMember = GroupCompany & { isParent: boolean; addedAt: string };
export type CompanyGroup = { id: string; name: string; baseCurrency: string | null; parent: GroupCompany; members: GroupMember[] };
/** The group this company owns, or the group of another company it is in. */
export type GroupState = { group: CompanyGroup | null; memberOf: { name: string; parent: { code: string; name: string } } | null };
/** One of the person's other companies; `reason` says why it cannot be added, null when it can. */
export type GroupCandidate = GroupCompany & { reason: string | null };

/** One company, what is taken out between the companies (slice 10.2b), or the group total. */
export type GroupColumn = { kind: 'company' | 'removed' | 'total'; companyId: string | null; code: string | null; label: string };
/** A pair of companies: what each shows of the other (the second's sign turned) and the difference. */
export type GroupMatch = { a: { companyId: string; code: string; name: string }; b: { companyId: string; code: string; name: string }; aShows: string; bShows: string; difference: string };
export type UnmatchedAccount = { companyId: string; companyCode: string; accountId: string; code: string; name: string };
export type GroupRateShown = { rateDate: string; rate: string };
/** A company with books in another currency, converted with the parent's rates (slice 10.2c): the rates used. */
export type GroupConversion = {
  companyId: string;
  code: string;
  name: string;
  currency: string;
  endRate: GroupRateShown | null;
  startRate: GroupRateShown | null;
  dailyRates: { count: number; first: GroupRateShown | null; last: GroupRateShown | null };
};
type GroupHeader = {
  group: { id: string; name: string; baseCurrency: string };
  from: string;
  to: string;
  companies: GroupCompany[];
  unmatched: UnmatchedAccount[];
  eliminations: boolean;
  linkedParties: number;
  matching: GroupMatch[];
  conversions: GroupConversion[];
};
export type GroupTrialBalance = GroupHeader & {
  rows: { kind?: 'difference' | 'exchange'; accountId: string; code: string; name: string; rootType: string; opening: Sides; period: Sides; closing: Sides }[];
  totals: { opening: Sides; period: Sides; closing: Sides };
  balanced: boolean;
};
type Sides = { debit: string; credit: string };
export type GroupProfitAndLoss = GroupHeader & {
  columns: GroupColumn[];
  income: StatementSection;
  expense: StatementSection;
  differenceBetweenCompanies: string[] | null;
  netProfit: string[];
};
export type GroupBalanceSheet = GroupHeader & {
  columns: GroupColumn[];
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  provisionalProfit: string[];
  exchangeDifference: string[] | null;
  differenceBetweenCompanies: string[] | null;
  totalLiabilitiesAndEquity: string[];
  difference: string[];
};
export type GroupReportKind = 'trial-balance' | 'profit-and-loss' | 'balance-sheet';

/** A customer or supplier of this company that is another company of its group (slice 10.2b). */
export type GroupPartyType = 'CUSTOMER' | 'SUPPLIER';
export type GroupPartyLink = { partyType: GroupPartyType; partyId: string; code: string; name: string; groupCompanyId: string; company: { code: string; name: string } | null };
export type GroupParties = { group: { name: string } | null; companies: { companyId: string; code: string; name: string }[]; links: GroupPartyLink[] };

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

/** Shows a change to the group itself while it is being saved. */
const groupIn = (change: (group: CompanyGroup) => CompanyGroup | null) =>
  editIn<GroupState>([...accountingKeys.all, 'company-group'], (state) => (state.group ? { ...state, group: change(state.group) } : state));

function useWrite<A>(fn: (args: A) => Promise<GroupState>, optimistic?: (args: A) => OptimisticPatch[]) {
  const qc = useQueryClient();
  // Group reports, the group and its candidates all change together.
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useCreateCompanyGroup = () => useWrite(async (name: string) => unwrap<GroupState>(await api.post('/accounting/group', { name })));
export const useRenameCompanyGroup = () => useWrite(async (name: string) => unwrap<GroupState>(await api.patch('/accounting/group', { name })), (name) => groupIn((group) => ({ ...group, name })));
export const useDeleteCompanyGroup = () => useWrite(async (_: void) => unwrap<GroupState>(await api.delete('/accounting/group')), () => groupIn(() => null));
export const useAddGroupMember = () => useWrite(async (companyId: string) => unwrap<GroupState>(await api.post('/accounting/group/members', { companyId })));
export const useRemoveGroupMember = () => useWrite(async (companyId: string) => unwrap<GroupState>(await api.delete(`/accounting/group/members/${companyId}`)), (companyId) => groupIn((group) => ({ ...group, members: group.members.filter((member) => member.companyId !== companyId) })));

export function useGroupReport<T>(kind: GroupReportKind, range: { from: string; to: string }, eliminate = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'group-report', kind, tenant, range, eliminate],
    queryFn: async () =>
      unwrap<T>(await api.get(`/accounting/group/reports/${kind}`, { params: { from: range.from || undefined, to: range.to || undefined, eliminate: eliminate ? undefined : 'false' } })),
    retry: false,
  });
}

export function useGroupParties(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'group-parties', tenant],
    queryFn: async () => unwrap<GroupParties>(await api.get('/accounting/group/parties')),
    enabled,
  });
}

/** Links a customer or supplier to a group company, or (groupCompanyId null) unlinks it. */
export function useLinkGroupParty() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (link: { partyType: GroupPartyType; partyId: string; groupCompanyId: string | null }) => unwrap<GroupParties>(await api.put('/accounting/group/parties', link)),
    optimistic: ({ partyType, partyId, groupCompanyId }) =>
      editIn<GroupParties>([...accountingKeys.all, 'group-parties'], (data) => {
        const company = data.companies.find((c) => c.companyId === groupCompanyId) ?? null;
        const same = (link: GroupPartyLink) => link.partyType === partyType && link.partyId === partyId;
        return {
          ...data,
          links: groupCompanyId ? data.links.map((link) => (same(link) ? { ...link, groupCompanyId, company } : link)) : data.links.filter((link) => !same(link)),
        };
      }),
    // The links and every group report change together.
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

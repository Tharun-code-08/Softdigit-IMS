import { keepPreviousData, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation } from '@/lib/optimistic';

/** What happens when a posting goes over a budget (accounting roadmap 6.5). */
export type BudgetAction = 'STOP' | 'WARN' | 'IGNORE';
export type BudgetStatus = 'DRAFT' | 'ACTIVE' | 'CANCELLED';

export const BUDGET_ACTION_LABEL: Record<BudgetAction, string> = { STOP: 'Stop the posting', WARN: 'Warn, and post', IGNORE: 'Not checked' };
export const BUDGET_STATUS_LABEL: Record<BudgetStatus, string> = { DRAFT: 'Draft', ACTIVE: 'Active', CANCELLED: 'Cancelled' };
export const MONTH_NAMES = ['Jan', 'Feb', 'Mar', 'Apr', 'May', 'Jun', 'Jul', 'Aug', 'Sep', 'Oct', 'Nov', 'Dec'];

type Ref = { id: string; code: string; name: string };

/** The dimension value a budget is for (slice 10.1c), such as project P-1; null covers the whole cost center. */
export type BudgetDimensionValue = Ref & { dimension: string };

/** "Project P-1 Fit-out". */
export const dimensionValueLabel = (v: BudgetDimensionValue) => `${v.dimension} ${v.code} ${v.name}`;

export type BudgetLine = { accountId: string; account: Ref; amount: string; monthly?: string[] };

export type Budget = {
  id: string;
  status: BudgetStatus;
  fiscalYear: { id: string; label: string; startDate: string; endDate: string; isClosed: boolean };
  costCenter: Ref & { isGroup: boolean };
  dimensionValue: BudgetDimensionValue | null;
  monthlyDistribution: { id: string; name: string } | null;
  annualAction: BudgetAction;
  monthlyAction: BudgetAction;
  remarks: string | null;
  total: string;
  accountCount: number;
  accounts?: BudgetLine[];
  activatedAt: string | null;
  cancelledAt: string | null;
  cancelReason: string | null;
};

/** One budget with each account spread over the fiscal year's months. */
export type BudgetDetail = Omit<Budget, 'accounts'> & { months: { start: string; label: string }[]; accounts: (BudgetLine & { monthly: string[] })[] };

export type BudgetInput = {
  fiscalYearId: string;
  costCenterId: string;
  dimensionValueId: string | null;
  monthlyDistributionId: string | null;
  annualAction: BudgetAction;
  monthlyAction: BudgetAction;
  remarks?: string;
  accounts: { accountId: string; amount: number }[];
};

/** How a year's budget is spread: a share per calendar month (1 = January), adding up to 100. */
export type MonthlyDistribution = { id: string; name: string; description: string | null; budgets: number; months: { month: number; percent: string }[] };
export type DistributionInput = { name: string; description?: string; months: { month: number; percent: number }[] };

export type CostCenter = { id: string; code: string; name: string; parentId: string | null; isGroup: boolean; shopId: string | null; isActive: boolean };

export type VarianceLine = {
  account: Ref;
  annual: string;
  budgetToDate: string;
  actualToDate: string;
  /** Budget less actual: negative when over. */
  variance: string;
  usedPercent: string | null;
  actualYear: string;
  monthly: { budget: string; actual: string }[];
};

export type BudgetVariance = {
  fiscalYear: { id: string; label: string; startDate: string; endDate: string };
  through: { month: string; label: string };
  months: { start: string; label: string }[];
  budgets: {
    id: string;
    costCenter: Ref & { isGroup: boolean };
    dimensionValue: BudgetDimensionValue | null;
    monthlyDistribution: { id: string; name: string } | null;
    annualAction: BudgetAction;
    monthlyAction: BudgetAction;
    lines: VarianceLine[];
    totals: { annual: string; budgetToDate: string; actualToDate: string; variance: string; actualYear: string };
  }[];
};

export type VarianceQuery = { fiscalYearId?: string; costCenterId?: string; dimensionValueId?: string; through?: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const keys = {
  budgets: (tenant: string, fiscalYearId?: string) => [...accountingKeys.all, 'budgets', tenant, fiscalYearId ?? 'all'] as const,
  budget: (tenant: string, id: string) => [...accountingKeys.all, 'budget', tenant, id] as const,
  distributions: (tenant: string) => [...accountingKeys.all, 'monthly-distributions', tenant] as const,
  costCenters: (tenant: string) => [...accountingKeys.all, 'cost-centers', tenant] as const,
  variance: (tenant: string, q: VarianceQuery) => [...accountingKeys.all, 'budget-variance', tenant, q.fiscalYearId ?? '', q.costCenterId ?? '', q.dimensionValueId ?? '', q.through ?? ''] as const,
};

export function useBudgets(fiscalYearId?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: keys.budgets(tenant, fiscalYearId),
    queryFn: async () => unwrap<Budget[]>(await api.get('/accounting/budgets', { params: fiscalYearId ? { fiscalYearId } : {} })),
  });
}

export function useBudget(id: string | null) {
  const tenant = useTenant();
  return useQuery({
    queryKey: keys.budget(tenant, id ?? ''),
    queryFn: async () => unwrap<BudgetDetail>(await api.get(`/accounting/budgets/${id}`)),
    enabled: Boolean(id),
  });
}

/** Saves a budget: a new draft, or the whole of an existing one. */
export function useSaveBudget() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, input }: { id?: string; input: BudgetInput }) =>
      unwrap<Budget>(id ? await api.patch(`/accounting/budgets/${id}`, input) : await api.post('/accounting/budgets', input)),
    optimistic: ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useActivateBudget() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => unwrap<Budget>(await api.post(`/accounting/budgets/${id}/activate`, {})),
    optimistic: (id) => patchIn(accountingKeys.all, id, { status: 'ACTIVE', activatedAt: new Date().toISOString() }),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useCancelBudget() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, reason }: { id: string; reason: string }) => unwrap<Budget>(await api.post(`/accounting/budgets/${id}/cancel`, { reason })),
    optimistic: ({ id, reason }) => patchIn(accountingKeys.all, id, { status: 'CANCELLED', cancelledAt: new Date().toISOString(), cancelReason: reason }),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useDeleteBudget() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/budgets/${id}`)),
    optimistic: (id) => removeIn(accountingKeys.all, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useMonthlyDistributions() {
  const tenant = useTenant();
  return useQuery({
    queryKey: keys.distributions(tenant),
    queryFn: async () => unwrap<MonthlyDistribution[]>(await api.get('/accounting/monthly-distributions')),
  });
}

export function useSaveDistribution() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async ({ id, input }: { id?: string; input: DistributionInput }) =>
      unwrap<MonthlyDistribution>(id ? await api.patch(`/accounting/monthly-distributions/${id}`, input) : await api.post('/accounting/monthly-distributions', input)),
    optimistic: ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useDeleteDistribution() {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/monthly-distributions/${id}`)),
    optimistic: (id) => removeIn(accountingKeys.all, id),
    onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }),
  });
}

export function useCostCenters() {
  const tenant = useTenant();
  return useQuery({
    queryKey: keys.costCenters(tenant),
    queryFn: async () => unwrap<CostCenter[]>(await api.get('/accounting/cost-centers')),
  });
}

export function useBudgetVariance(query: VarianceQuery) {
  const tenant = useTenant();
  return useQuery({
    queryKey: keys.variance(tenant, query),
    queryFn: async () => unwrap<BudgetVariance>(await api.get('/accounting/budgets/variance', { params: varianceParams(query) })),
    // Keep the last report (and its month list) while the next one loads, so the filters stay usable.
    placeholderData: keepPreviousData,
  });
}

/** Downloads the variance report as CSV. */
export async function downloadBudgetVarianceCsv(query: VarianceQuery, filename: string) {
  const res = await api.get('/accounting/budgets/variance/csv', { params: varianceParams(query), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

const varianceParams = (q: VarianceQuery) => ({
  ...(q.fiscalYearId ? { fiscalYearId: q.fiscalYearId } : {}),
  ...(q.costCenterId ? { costCenterId: q.costCenterId } : {}),
  ...(q.dimensionValueId ? { dimensionValueId: q.dimensionValueId } : {}),
  ...(q.through ? { through: q.through } : {}),
});

/** Twelve equal shares adding up to exactly 100 (8.3333 each, December 8.3337), as text for the form. */
export const evenShares = (): string[] => Array.from({ length: 12 }, (_, i) => (i === 11 ? '8.3337' : '8.3333'));

/** The shares' total to four decimals (as the API checks it), without floating-point dust. */
export const sharesTotal = (shares: (string | number)[]): number => Math.round(shares.reduce<number>((sum, s) => sum + (Number(s) || 0), 0) * 10_000) / 10_000;

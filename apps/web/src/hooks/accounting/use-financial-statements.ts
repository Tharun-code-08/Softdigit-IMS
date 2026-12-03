import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import { apiData } from '@/lib/api-data';
import type { AppliedDimension } from './use-dimensions';

export type Periodicity = 'MONTHLY' | 'QUARTERLY' | 'HALF_YEARLY' | 'YEARLY';
export const PERIODICITY_LABELS: Record<Periodicity, string> = { YEARLY: 'Whole range', HALF_YEARLY: 'Half-yearly', QUARTERLY: 'Quarterly', MONTHLY: 'Monthly' };

export type ReportColumn = { label: string; from: string; to: string };
export type StatementRow = { accountId: string; code: string; name: string; depth: number; isGroup: boolean; amounts: string[] };
export type StatementSection = { rows: StatementRow[]; total: string[] };

export type ProfitAndLoss = {
  from: string;
  to: string;
  periodicity: Periodicity;
  shopId: string | null;
  dimension?: AppliedDimension | null;
  columns: ReportColumn[];
  income: StatementSection;
  expense: StatementSection;
  netProfit: string[];
};

export type BalanceSheet = {
  from: string;
  to: string;
  periodicity: Periodicity;
  columns: ReportColumn[];
  asset: StatementSection;
  liability: StatementSection;
  equity: StatementSection;
  provisionalProfit: string[];
  totalLiabilitiesAndEquity: string[];
  difference: string[];
};

export type CashFlow = {
  from: string;
  to: string;
  sections: { key: 'operating' | 'investing' | 'financing'; title: string; lines: { label: string; amount: string }[]; total: string }[];
  netChange: string;
  openingCash: string;
  closingCash: string;
  reconciles: boolean;
};

export type StatementFilters = { from: string; to: string; periodicity: Periodicity; shopId?: string; dimensionId?: string; dimensionValue?: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const blankToUndefined = (params: Record<string, string | undefined>) =>
  Object.fromEntries(Object.entries(params).map(([k, v]) => [k, v || undefined]));

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function useProfitAndLoss(filters: StatementFilters, enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'profit-and-loss', tenant, filters],
    queryFn: async () => unwrap<ProfitAndLoss>(await api.get('/accounting/reports/profit-and-loss', { params: blankToUndefined(filters) })),
    enabled,
  });
}

export function useBalanceSheet(filters: StatementFilters) {
  const tenant = useTenant();
  const { shopId: _ignored, dimensionId: _noDimension, dimensionValue: _noValue, ...params } = filters;
  return useQuery({
    queryKey: [...accountingKeys.all, 'balance-sheet', tenant, params],
    queryFn: async () => unwrap<BalanceSheet>(await api.get('/accounting/reports/balance-sheet', { params: blankToUndefined(params) })),
  });
}

export function useCashFlow(from: string, to: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'cash-flow', tenant, from, to],
    queryFn: async () => unwrap<CashFlow>(await api.get('/accounting/reports/cash-flow', { params: blankToUndefined({ from, to }) })),
  });
}

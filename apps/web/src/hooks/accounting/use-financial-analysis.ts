import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import type { ReportColumn, StatementSection } from './use-financial-statements';
import { apiData } from '@/lib/api-data';

/** Financial ratios, profitability and statements by shop (accounting roadmap 8.1a). */
export type RatioUnit = 'TIMES' | 'PERCENT' | 'DAYS';
export type RatioGroup = 'LIQUIDITY' | 'SOLVENCY' | 'PROFITABILITY' | 'TURNOVER';
export const RATIO_GROUP_LABEL: Record<RatioGroup, string> = { LIQUIDITY: 'Liquidity', SOLVENCY: 'Solvency', PROFITABILITY: 'Profitability', TURNOVER: 'Turnover' };

export type FinancialRatios = {
  from: string;
  to: string;
  columns: ReportColumn[];
  ratios: { key: string; group: RatioGroup; label: string; unit: RatioUnit; formula: string; values: { value: string | null; reason?: string }[] }[];
  inputs: Record<string, string | number>[];
  /** Parts of the chart the ratios could not find. */
  missing: string[];
};

export type ProfitFigures = { income: string; directExpense: string; grossProfit: string; indirectExpense: string; netProfit: string; netMargin: string | null };
export type Dimension = 'SHOP' | 'COST_CENTER';
export type Profitability = {
  from: string;
  to: string;
  dimension: Dimension;
  rows: (ProfitFigures & { id: string | null; code: string | null; name: string; depth: number; isGroup: boolean })[];
  total: ProfitFigures;
};

export type BranchStatementKind = 'PROFIT_AND_LOSS' | 'BALANCE_SHEET';
export type BranchStatement = {
  statement: BranchStatementKind;
  from: string;
  to: string;
  columns: { shopId: string | null; label: string; total?: boolean }[];
  sections: (StatementSection & { key: string; title: string })[];
  netProfit?: string[];
  provisionalProfit?: string[];
  difference?: string[];
};

export type Range = { from?: string; to?: string };

/** Gross profit on sales (8.1b). */
export type GrossProfitGroup = 'INVOICE' | 'PRODUCT' | 'CUSTOMER' | 'SHOP';
export type GrossProfitFigures = { revenue: string; cost: string; grossProfit: string; margin: string | null; estimatedRevenue: string; lines: number };
export type GrossProfit = {
  from: string;
  to: string;
  groupBy: GrossProfitGroup;
  rows: (GrossProfitFigures & { key: string; label: string; detail: string | null })[];
  total: GrossProfitFigures;
  /** Revenue by how its cost was found: shipped (what left stock), average (an estimate), none (no goods). */
  revenueByBasis: { SHIPPED: string; AVERAGE: string; NONE: string };
  /** Credit notes in the range, before GST, not taken off the figures. */
  creditNotes: { count: number; amount: string };
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const clean = (params: Record<string, string | undefined>) => Object.fromEntries(Object.entries(params).filter(([, v]) => v));
const BASE = '/accounting/reports';

export function useFinancialRatios(range: Range) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'financial-ratios', tenant, range.from ?? '', range.to ?? ''],
    queryFn: async () => unwrap<FinancialRatios>(await api.get(`${BASE}/financial-ratios`, { params: clean(range) })),
  });
}

export function useProfitability(range: Range, dimension: Dimension) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'profitability', tenant, range.from ?? '', range.to ?? '', dimension],
    queryFn: async () => unwrap<Profitability>(await api.get(`${BASE}/profitability`, { params: clean({ ...range, dimension }) })),
  });
}

export function useBranchStatement(range: Range, statement: BranchStatementKind) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'branch-statement', tenant, range.from ?? '', range.to ?? '', statement],
    queryFn: async () => unwrap<BranchStatement>(await api.get(`${BASE}/branch-statements`, { params: clean({ ...range, statement }) })),
  });
}

export function useGrossProfit(range: Range, groupBy: GrossProfitGroup) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'gross-profit', tenant, range.from ?? '', range.to ?? '', groupBy],
    queryFn: async () => unwrap<GrossProfit>(await api.get(`${BASE}/gross-profit`, { params: clean({ ...range, groupBy }) })),
  });
}

/** Downloads one of the analysis reports as CSV. */
export async function downloadAnalysisCsv(report: 'financial-ratios' | 'profitability' | 'branch-statements' | 'gross-profit', params: Record<string, string | undefined>, filename: string) {
  const res = await api.get(`${BASE}/${report}/csv`, { params: clean(params), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

/** "4.17", "40.00%", "60.83 days" — or the reason it has none. */
export function ratioText(value: { value: string | null; reason?: string }, unit: RatioUnit): string {
  if (value.value === null) return '—';
  return unit === 'PERCENT' ? `${value.value}%` : unit === 'DAYS' ? `${value.value} days` : value.value;
}

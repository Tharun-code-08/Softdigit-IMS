import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import type { Periodicity, ReportColumn } from './use-financial-statements';
import { apiData } from '@/lib/api-data';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** Custom financial statements (accounting roadmap 8.1c). */
export type StatementBasis = 'PERIOD' | 'BALANCE';
export type StatementRowKind = 'HEADING' | 'ACCOUNTS' | 'FORMULA';
export const BASIS_LABEL: Record<StatementBasis, string> = { PERIOD: 'Over a period (like the profit and loss)', BALANCE: 'At the end of a period (like the balance sheet)' };
export const ROW_KIND_LABEL: Record<StatementRowKind, string> = { HEADING: 'Heading', ACCOUNTS: 'Accounts', FORMULA: 'Formula' };

export type StatementRow = {
  kind: StatementRowKind;
  label: string;
  code: string | null;
  accountIds: string[];
  accountTypes: string[];
  creditPositive: boolean;
  formula: string | null;
  isPercent: boolean;
  bold: boolean;
  indent: number;
  hidden: boolean;
};

export type StatementTemplateSummary = { id: string; name: string; description: string | null; basis: StatementBasis; rows: number; updatedAt: string };
export type StatementTemplate = { id: string; name: string; description: string | null; basis: StatementBasis; rows: (StatementRow & { lineNo: number })[] };
export type StatementTemplateInput = { name: string; description?: string; basis: StatementBasis; rows: StatementRow[] };

export type StatementRun = {
  template: { id: string; name: string; description: string | null; basis: StatementBasis };
  from: string;
  to: string;
  periodicity: Periodicity;
  shopId: string | null;
  columns: ReportColumn[];
  rows: { lineNo: number; kind: StatementRowKind; label: string; code: string | null; bold: boolean; indent: number; isPercent: boolean; values: (string | null)[] }[];
};
export type RunQuery = { from?: string; to?: string; periodicity?: Periodicity; shopId?: string };

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const clean = (params: Record<string, string | undefined>) => Object.fromEntries(Object.entries(params).filter(([, v]) => v));
const BASE = '/accounting/statement-templates';

export function useStatementTemplates() {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'statement-templates', tenant], queryFn: async () => unwrap<StatementTemplateSummary[]>(await api.get(BASE)) });
}

export function useStatementTemplate(id: string | null) {
  const tenant = useTenant();
  return useQuery({ queryKey: [...accountingKeys.all, 'statement-template', tenant, id ?? ''], queryFn: async () => unwrap<StatementTemplate>(await api.get(`${BASE}/${id}`)), enabled: Boolean(id) });
}

export function useStatementRun(id: string | null, query: RunQuery) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'statement-run', tenant, id ?? '', query.from ?? '', query.to ?? '', query.periodicity ?? '', query.shopId ?? ''],
    queryFn: async () => unwrap<StatementRun>(await api.get(`${BASE}/${id}/run`, { params: clean(query) })),
    enabled: Boolean(id),
  });
}

function useTemplateMutation<I, O>(fn: (input: I) => Promise<O>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useSaveStatementTemplate = () =>
  useTemplateMutation(async ({ id, input }: { id?: string; input: StatementTemplateInput }) => unwrap<StatementTemplate>(id ? await api.patch(`${BASE}/${id}`, input) : await api.post(BASE, input)), ({ id, input }) => (id ? patchIn(accountingKeys.all, id, input) : []));
export const useDeleteStatementTemplate = () => useTemplateMutation(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`${BASE}/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useAddSampleStatement = () => useTemplateMutation(async () => unwrap<StatementTemplate>(await api.post(`${BASE}/sample`, {})));

export async function downloadStatementCsv(id: string, query: RunQuery, filename: string) {
  const res = await api.get(`${BASE}/${id}/run/csv`, { params: clean(query), responseType: 'blob' });
  const url = URL.createObjectURL(res.data as Blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  a.click();
  URL.revokeObjectURL(url);
}

export const blankRow = (kind: StatementRowKind = 'ACCOUNTS'): StatementRow => ({ kind, label: '', code: null, accountIds: [], accountTypes: [], creditPositive: false, formula: null, isPercent: false, bold: false, indent: 0, hidden: false });

/** "1,32,000.00", "40.00%", blank for a heading or a value that cannot be worked out. */
export function statementValue(value: string | null, isPercent: boolean): string {
  if (value === null) return '';
  const n = Number(value);
  return isPercent ? `${n.toFixed(2)}%` : n.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
}

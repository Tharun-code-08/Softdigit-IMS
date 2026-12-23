import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { accountingKeys } from './use-accounting-status';
import type { StatementSection } from './use-financial-statements';
import { addIn, addRow, draftRow, patchIn, patchRow, removeIn, removeRow, useOptimisticMutation, within, withinRow, type OptimisticPatch } from '@/lib/optimistic';

/** At most this many dimensions per company (as the server checks). */
export const MAX_DIMENSIONS = 5;

export type DimensionValue = { id: string; dimensionId: string; code: string; name: string; isActive: boolean };
export type Dimension = { id: string; name: string; requiredOnPnl: boolean; isActive: boolean; sortOrder: number; values: DimensionValue[] };

/** A report filter: one value of a dimension, or 'none' for lines with no value. Empty strings: no filter. */
export type DimensionFilter = { dimensionId: string; dimensionValue: string };
export const NO_DIMENSION_FILTER: DimensionFilter = { dimensionId: '', dimensionValue: '' };
/** The filter as report query parameters: both parts, or neither. */
export const dimensionParams = (f: DimensionFilter | undefined) => (f?.dimensionId && f.dimensionValue ? { dimensionId: f.dimensionId, dimensionValue: f.dimensionValue } : {});

/** The filter a report applied, as the server names it. */
export type AppliedDimension = { id: string; name: string; valueId: string | null; valueLabel: string };

export type ProfitAndLossByDimension = {
  from: string;
  to: string;
  shopId: string | null;
  dimension: { id: string; name: string };
  columns: { valueId: string | null; label: string; kind: 'VALUE' | 'NONE' | 'TOTAL' }[];
  income: StatementSection;
  expense: StatementSection;
  netProfit: string[];
};

const unwrap = <T,>(res: { data?: unknown }) => apiData<T>(res);
const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
export const dimensionKeys = { list: (tenant: string) => [...accountingKeys.all, 'dimensions', tenant] as const };

export function useDimensions(enabled = true) {
  const tenant = useTenant();
  return useQuery({
    queryKey: dimensionKeys.list(tenant),
    queryFn: async () => unwrap<Dimension[]>(await api.get('/accounting/dimensions')),
    enabled,
  });
}

/**
 * The dimensions for an invoice, credit note or bill form (slice 10.1b): none, quietly, for a company without
 * accounting or a user who cannot read it, so the form simply shows no pickers. Cached apart from useDimensions, so an
 * empty answer here never stands in for the set-up page's list.
 */
export function useDocumentDimensions() {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...dimensionKeys.list(tenant), 'documents'] as const,
    queryFn: async () => {
      try {
        return unwrap<Dimension[]>(await api.get('/accounting/dimensions'));
      } catch {
        return [] as Dimension[];
      }
    },
    retry: false,
  });
}

/** A { dimensionId: valueId } as a form keeps it, without the blanks; undefined when nothing is chosen. */
export function chosenDimensions(value: Record<string, string> | undefined): Record<string, string> | undefined {
  const chosen = Object.fromEntries(Object.entries(value ?? {}).filter(([, v]) => v));
  return Object.keys(chosen).length ? chosen : undefined;
}

function useWrite<A, R>(fn: (args: A) => Promise<R>, optimistic?: (args: A) => OptimisticPatch[]) {
  const qc = useQueryClient();
  // Reports and journals show dimension names, so everything accounting is refreshed.
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: accountingKeys.all }) });
}

export const useCreateDimension = () =>
  useWrite(async (input: { name: string; requiredOnPnl?: boolean }) => unwrap<Dimension>(await api.post('/accounting/dimensions', input)), (input) => addIn([...accountingKeys.all, 'dimensions'], draftRow({ requiredOnPnl: false, isActive: true, sortOrder: 0, values: [], ...input })));
export const useUpdateDimension = () =>
  useWrite(async ({ id, ...input }: { id: string; name?: string; requiredOnPnl?: boolean; isActive?: boolean }) => unwrap<Dimension>(await api.patch(`/accounting/dimensions/${id}`, input)), ({ id, ...input }) => patchIn(accountingKeys.all, id, input));
export const useDeleteDimension = () => useWrite(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/dimensions/${id}`)), (id) => removeIn(accountingKeys.all, id));
export const useCreateDimensionValue = () =>
  useWrite(async ({ dimensionId, ...input }: { dimensionId: string; code: string; name: string }) => unwrap<DimensionValue>(await api.post(`/accounting/dimensions/${dimensionId}/values`, input)), ({ dimensionId, code, name }) => [
      { key: [...accountingKeys.all, 'dimensions'], update: withinRow(dimensionId, 'values', addRow(draftRow({ dimensionId, code, name, isActive: true }))) },
    ]);
export const useUpdateDimensionValue = () =>
  useWrite(async ({ id, ...input }: { id: string; code?: string; name?: string; isActive?: boolean }) => unwrap<DimensionValue>(await api.patch(`/accounting/dimensions/values/${id}`, input)), ({ id, ...input }) => [{ key: [...accountingKeys.all, 'dimensions'], update: within('values', patchRow(id, input)) }]);
export const useDeleteDimensionValue = () => useWrite(async (id: string) => unwrap<{ deleted: true }>(await api.delete(`/accounting/dimensions/values/${id}`)), (id) => [{ key: [...accountingKeys.all, 'dimensions'], update: within('values', removeRow(id)) }]);

export function useProfitAndLossByDimension(query: { from: string; to: string; dimensionId: string; shopId?: string }) {
  const tenant = useTenant();
  return useQuery({
    queryKey: [...accountingKeys.all, 'profit-and-loss-by-dimension', tenant, query],
    queryFn: async () =>
      unwrap<ProfitAndLossByDimension>(
        await api.get('/accounting/reports/profit-and-loss-by-dimension', {
          params: { dimensionId: query.dimensionId, from: query.from || undefined, to: query.to || undefined, shopId: query.shopId || undefined },
        }),
      ),
    enabled: Boolean(query.dimensionId),
  });
}

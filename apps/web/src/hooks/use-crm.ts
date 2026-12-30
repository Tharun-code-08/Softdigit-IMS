import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useModuleUsable } from '@/hooks/use-module-config';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { addIn, draftRow, patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B2.2: customer groups, territories and sales persons (the page `/customer-groups`, module crm-groups; its API paths stay under `/crm`). */

export type CrmKind = 'customer-groups' | 'territories' | 'sales-persons';

export type CrmNode = {
  id: string;
  name: string;
  parentId: string | null;
  isGroup: boolean;
  isDefault?: boolean;
  isActive: boolean;
  /** Sales persons only. */
  userId?: string | null;
  commissionRate?: number | string;
  user?: { id: string; name: string; email: string } | null;
  _count?: { customers?: number; children?: number; priceLists?: number; pricingRules?: number; salesOrders?: number; invoices?: number };
};

export type CrmNodeInput = {
  name?: string;
  parentId?: string | null;
  isGroup?: boolean;
  isDefault?: boolean;
  isActive?: boolean;
  userId?: string | null;
  commissionRate?: number;
};

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}
export const crmKeys = { all: ['crm'] as const, list: (tenant: string, kind: CrmKind) => ['crm', tenant, kind] as const };

/** A tree's nodes; empty (and not asked for) while the module is off. */
export function useCrmNodes(kind: CrmKind) {
  const tenant = useTenant();
  const usable = useModuleUsable()('crm-groups');
  return useQuery({
    queryKey: crmKeys.list(tenant, kind),
    queryFn: async () => apiData<CrmNode[]>(await api.get(`/crm/${kind}`)),
    enabled: usable,
    staleTime: 60_000,
  });
}

function useCrmMutation<I>(fn: (input: I) => Promise<unknown>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: fn, optimistic,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: crmKeys.all });
      void qc.invalidateQueries({ queryKey: ['customers'] });
      void qc.invalidateQueries({ queryKey: ['pricing'] });
    },
  });
}

export const useCreateCrmNode = (kind: CrmKind) => useCrmMutation(async (input: CrmNodeInput) => apiData<CrmNode>(await api.post(`/crm/${kind}`, input)), (input) => addIn(crmKeys.list(useAuthStore.getState().user?.companyId ?? useAuthStore.getState().user?.id ?? 'anon', kind), draftRow({ parentId: null, isGroup: false, isActive: true, ...input })));
export const useUpdateCrmNode = (kind: CrmKind) =>
  useCrmMutation(async ({ id, ...input }: { id: string } & CrmNodeInput) => apiData<CrmNode>(await api.patch(`/crm/${kind}/${id}`, input)), ({ id, ...input }) => patchIn(crmKeys.all, id, { ...input, isDefault: undefined }));
export const useDeleteCrmNode = (kind: CrmKind) => useCrmMutation(async ({ id }: { id: string }) => apiData<{ deleted: boolean }>(await api.delete(`/crm/${kind}/${id}`)), ({ id }) => removeIn(crmKeys.all, id));

// ─── B2.2c reports ────────────────────────────────────────────────────────────

export type SalesBy = 'group' | 'territory' | 'sales-person';
export type CrmSalesRow = { key: string | null; name: string; path: string; invoices: number; beforeTax: number; tax: number; total: number; credited: number };
export type CrmSalesReport = { by: SalesBy; from: string; to: string; rows: CrmSalesRow[]; totals: Omit<CrmSalesRow, 'key' | 'name' | 'path'> };
export type CommissionPerson = { salesPersonId: string; salesPersonName: string; rate: number; invoices: number; beforeTax: number; commission: number; earned: number };
export type CommissionLine = {
  invoiceId: string;
  invoiceNumber: string;
  invoiceDate: string;
  customerName: string;
  salesPersonId: string;
  salesPersonName: string;
  rate: number;
  beforeTax: number;
  due: number;
  paid: number;
  paidShare: number;
  commission: number;
  earned: number;
};
export type CommissionReport = { from: string; to: string; people: CommissionPerson[]; invoices: CommissionLine[] };

export function useCrmSalesReport(by: SalesBy, from: string, to: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['crm', tenant, 'reports', 'sales', by, from, to],
    queryFn: async () => apiData<CrmSalesReport>(await api.get('/crm/reports/sales', { params: { by, from, to } })),
    enabled: Boolean(from && to && from <= to),
  });
}

export function useCommissionReport(from: string, to: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['crm', tenant, 'reports', 'commission', from, to],
    queryFn: async () => apiData<CommissionReport>(await api.get('/crm/reports/commission', { params: { from, to } })),
    enabled: Boolean(from && to && from <= to),
  });
}

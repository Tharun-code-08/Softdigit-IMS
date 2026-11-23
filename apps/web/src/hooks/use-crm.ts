import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useModuleUsable } from '@/hooks/use-module-config';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';

/** B2.2: customer groups, territories and sales persons (`/crm`, module crm-groups). */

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

function useCrmMutation<I>(fn: (input: I) => Promise<unknown>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: crmKeys.all });
      void qc.invalidateQueries({ queryKey: ['customers'] });
      void qc.invalidateQueries({ queryKey: ['pricing'] });
    },
  });
}

export const useCreateCrmNode = (kind: CrmKind) => useCrmMutation(async (input: CrmNodeInput) => apiData<CrmNode>(await api.post(`/crm/${kind}`, input)));
export const useUpdateCrmNode = (kind: CrmKind) =>
  useCrmMutation(async ({ id, ...input }: { id: string } & CrmNodeInput) => apiData<CrmNode>(await api.patch(`/crm/${kind}/${id}`, input)));
export const useDeleteCrmNode = (kind: CrmKind) => useCrmMutation(async ({ id }: { id: string }) => apiData<{ deleted: boolean }>(await api.delete(`/crm/${kind}/${id}`)));

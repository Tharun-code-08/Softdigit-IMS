import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B3.4a: landed cost vouchers (`/landed-costs`): freight, duty and insurance added to the cost of goods received. */

export type LandedCostAllocation = 'VALUE' | 'QUANTITY';
export type LandedCostLinePreview = { grItemId: string; grNumber: string; productCode: string; quantity: string; lineValue: string; amount: string; onHand: string; stockAmount: string; cogsAmount: string };
export type LandedCostVoucher = {
  id: string;
  voucherNumber: string;
  voucherDate: string;
  shopId: string;
  allocation: LandedCostAllocation;
  status: 'DRAFT' | 'POSTED';
  notes: string | null;
  total: string | number;
  shop: { id: string; shopNumber: string; shopName: string };
  receipts?: { grId: string; goodsReceipt: { id: string; grNumber: string; grDate: string; supplierName: string | null; totalValue: string } }[];
  charges?: { id: string; description: string; amount: string; accountId: string | null; account: { id: string; code: string; name: string } | null }[];
  lines?: { id: string; amount: string; stockAmount: string; cogsAmount: string; product: { productCode: string; description: string }; grItem: { quantity: string; lineValue: string } }[];
  preview?: LandedCostLinePreview[] | null;
  _count?: { receipts: number };
};
export type LandedCostInput = { shopId: string; voucherDate: string; allocation: LandedCostAllocation; notes?: string; receiptIds: string[]; charges: { description: string; amount: number; accountId?: string }[] };
export type ChargeAccount = { id: string; code: string; name: string; accountType: string | null };

const useTenant = () => useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
const REFUSED = new Set(['RECEIVABLE', 'PAYABLE', 'STOCK', 'STOCK_RECEIVED_NOT_BILLED']);

export function useLandedCosts(filters: { status?: string } = {}) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['landed-costs', tenant, filters],
    queryFn: async () => apiData<LandedCostVoucher[]>(await api.get('/landed-costs', { params: { status: filters.status || undefined } })) ?? [],
  });
}

export function useLandedCost(id: string | null | undefined) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['landed-costs', tenant, 'one', id],
    queryFn: async () => apiData<LandedCostVoucher>(await api.get(`/landed-costs/${id}`)),
    enabled: !!id,
  });
}

/** Accounts a charge can be credited to (books set up): not a party's account or stock. Empty without books. */
export function useChargeAccounts() {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['landed-costs', tenant, 'accounts'],
    queryFn: async () => {
      try {
        const rows = (apiData<(ChargeAccount & { isGroup: boolean; isActive: boolean; isFrozen: boolean })[]>(await api.get('/accounting/accounts')) ?? []);
        return rows.filter((a) => !a.isGroup && a.isActive && !a.isFrozen && !(a.accountType && REFUSED.has(a.accountType))).sort((a, b) => a.code.localeCompare(b.code, undefined, { numeric: true }));
      } catch {
        return [] as ChargeAccount[];
      }
    },
    staleTime: 60_000,
  });
}

function useVoucherMutation<V>(fn: (vars: V) => Promise<unknown>, optimistic?: (vars: V) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({
    mutationFn: async (vars: V) => apiData<LandedCostVoucher>((await fn(vars)) as never), optimistic,
    onSuccess: () => qc.invalidateQueries({ queryKey: ['landed-costs'] }),
  });
}

export const useCreateLandedCost = () => useVoucherMutation((input: LandedCostInput) => api.post('/landed-costs', input));
export const useUpdateLandedCost = () => useVoucherMutation(({ id, input }: { id: string; input: LandedCostInput }) => api.put(`/landed-costs/${id}`, input));
export const usePostLandedCost = () => useVoucherMutation((id: string) => api.post(`/landed-costs/${id}/post`));
export const useDeleteLandedCost = () => useVoucherMutation((id: string) => api.delete(`/landed-costs/${id}`), (id) => removeIn(['landed-costs'], id));

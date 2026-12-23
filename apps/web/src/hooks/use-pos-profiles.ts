import { useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';
import { patchIn, removeIn, useOptimisticMutation, type OptimisticPatch } from '@/lib/optimistic';

/** B4a: till profiles (`/pos/profiles`). */

export type ReceiptFormat = 'A4' | 'THERMAL_80' | 'THERMAL_58';
export type PosProfile = {
  id: string;
  name: string;
  shopId: string;
  priceListId: string | null;
  paymentMethods: string[];
  defaultCustomerId: string | null;
  receiptFormat: ReceiptFormat;
  receiptFooter: string | null;
  isDefault: boolean;
  isActive: boolean;
  /** B4b: a sale needs an open shift on this till. */
  requiresShift?: boolean;
  shop?: { id: string; shopName: string };
  priceList?: { id: string; name: string } | null;
  defaultCustomer?: { id: string; customerName: string; customerCode?: string } | null;
};
export type PosProfileInput = Partial<Omit<PosProfile, 'id' | 'shop' | 'priceList' | 'defaultCustomer'>>;

/** The methods a till offers when its profile names none. */
export const STANDARD_POS_METHODS = ['CASH', 'UPI', 'CARD', 'BANK_TRANSFER', 'OTHER'];

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

export function usePosProfiles(shopId?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['pos-profiles', tenant, shopId ?? 'all'],
    queryFn: async () => apiData<PosProfile[]>(await api.get('/pos/profiles', { params: { shopId: shopId || undefined } })),
    staleTime: 60_000,
  });
}

function useProfileMutation<I>(fn: (input: I) => Promise<unknown>, optimistic?: (input: I) => OptimisticPatch[]) {
  const qc = useQueryClient();
  return useOptimisticMutation({ mutationFn: fn, optimistic, onSuccess: () => qc.invalidateQueries({ queryKey: ['pos-profiles'] }) });
}
export const useSavePosProfile = () =>
  useProfileMutation(async ({ id, ...input }: { id?: string } & PosProfileInput) => apiData<PosProfile>(id ? await api.patch(`/pos/profiles/${id}`, input) : await api.post('/pos/profiles', input)), ({ id, ...input }) => (id ? patchIn(['pos-profiles'], id, { ...input, isDefault: undefined }) : []));
export const useDeletePosProfile = () => useProfileMutation(async ({ id }: { id: string }) => api.delete(`/pos/profiles/${id}`), ({ id }) => removeIn(['pos-profiles'], id));

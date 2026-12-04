import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { apiData } from '@/lib/api-data';
import { useAuthStore } from '@/store/authStore';

/** B4b: till shifts (`/pos/shifts`): an opening cash float and a counted close. */

export type PosShift = {
  id: string;
  shopId: string;
  posProfileId: string | null;
  posProfile?: { id: string; name: string } | null;
  businessDate: string;
  status: 'OPEN' | 'CLOSED';
  openingCash: string | number;
  openedAt: string;
  openedByName: string | null;
  /** Running totals while open; the counted figures once closed. */
  salesCount: number;
  salesTotal: string | number;
  /** The money: left out by the API without customer_payment:read (a blind count). */
  paymentTotals?: Record<string, number> | null;
  cashSales?: string | number;
  expectedCash?: string | number;
  actualCash?: string | number | null;
  variance?: string | number;
  varianceReason?: string | null;
  closedAt: string | null;
  closedByName: string | null;
};

function useTenant() {
  return useAuthStore((s) => s.user?.companyId ?? s.user?.id ?? 'anon');
}

/** The shop's open shifts, with their running totals. */
export function useOpenShifts(shopId?: string) {
  const tenant = useTenant();
  return useQuery({
    queryKey: ['pos-shifts', tenant, shopId ?? 'mine', 'OPEN'],
    queryFn: async () => apiData<PosShift[]>(await api.get('/pos/shifts', { params: { shopId: shopId || undefined, status: 'OPEN' } })),
    staleTime: 15_000,
  });
}

function useShiftMutation<I, O>(fn: (input: I) => Promise<O>) {
  const qc = useQueryClient();
  return useMutation({
    mutationFn: fn,
    onSuccess: () => {
      void qc.invalidateQueries({ queryKey: ['pos-shifts'] });
      void qc.invalidateQueries({ queryKey: ['store-closings'] });
    },
  });
}

export const useOpenShift = () =>
  useShiftMutation(async (input: { shopId?: string; posProfileId?: string; openingCash: number }) => apiData<PosShift>(await api.post('/pos/shifts', input)));
export const useCloseShift = () =>
  useShiftMutation(async ({ id, ...input }: { id: string; actualCash: number; varianceReason?: string }) => apiData<PosShift>(await api.post(`/pos/shifts/${id}/close`, input)));

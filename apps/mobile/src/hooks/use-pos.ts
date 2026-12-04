import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { invoiceKeys, productKeys } from '@/lib/query-keys';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import type { TillLine, TillPayment } from '@/lib/pos/till';

export type Till = {
  id: string;
  name: string;
  shopId: string;
  paymentMethods: string[];
  requiresShift: boolean;
  isDefault: boolean;
  isActive: boolean;
  defaultCustomer: { id: string; customerName: string; customerCode?: string } | null;
};

export type Shift = {
  id: string;
  status: 'OPEN' | 'CLOSED';
  posProfileId: string | null;
  businessDate: string;
  openingCash: string;
  salesCount: number;
  paymentTotals: Record<string, number>;
  cashSales: string;
  expectedCash: string;
  actualCash: string | null;
  variance: string;
  varianceReason?: string | null;
  openedAt: string;
  closedAt: string | null;
  openedByName: string | null;
  closedByName: string | null;
  posProfile?: { name: string } | null;
};

export const posKeys = {
  all: ['pos'] as const,
  tills: (shopId: string) => [...posKeys.all, 'tills', shopId] as const,
  shifts: (shopId: string, status?: string) => [...posKeys.all, 'shifts', shopId, status ?? 'all'] as const,
};

/** The shop's active tills (till profiles), the default first. */
export function useTills(shopId: string) {
  return useQuery({
    queryKey: posKeys.tills(shopId),
    queryFn: async () => {
      const rows = unwrapData<Till[]>((await api.get('/pos/profiles', { params: { shopId } })).data);
      return (Array.isArray(rows) ? rows : []).filter((t) => t.isActive);
    },
    enabled: !!shopId,
    retry: false,
  });
}

export function useShifts(shopId: string, status?: 'OPEN' | 'CLOSED') {
  return useQuery({
    queryKey: posKeys.shifts(shopId, status),
    queryFn: async () => {
      const rows = unwrapData<Shift[]>((await api.get('/pos/shifts', { params: { shopId, ...(status ? { status } : {}) } })).data);
      return Array.isArray(rows) ? rows : [];
    },
    enabled: !!shopId,
    retry: false,
  });
}

/** `walkIn`: to the shop's walk-in customer even on a till with another default; a sale names the buyer. */
export type SaleBody = { shopId: string; posProfileId?: string; customerId?: string; walkIn?: boolean; walkInName?: string; walkInPhone?: string; lines: TillLine[] };

/** POST /pos/sales/preview (A15). */
export type SalePreview = {
  posProfileId: string | null;
  shiftRequired: boolean;
  customer: { id: string; customerName: string };
  currency: string | null;
  pricesIncludeTax: boolean;
  placeOfSupply: string | null;
  lines: (ServerLine & { productId: string; productCode: string; needsSerials: boolean })[];
  totals: ServerTotals;
  shortfalls: { productId: string; productCode: string; needed: string; available: string }[];
};

export type CompletedSale = { invoice: { id: string; invoiceNumber: string; totalValue: string | number; walkInName?: string | null; walkInPhone?: string | null; customer?: { customerName?: string; email?: string | null } | null } };

/** Completes the sale; the key makes a retry return the sale already made. */
export function useCompleteSale() {
  const queryClient = useQueryClient();
  return useMutation({
    mutationFn: async ({ key, body, payments }: { key: string; body: SaleBody; payments: TillPayment[] }) =>
      unwrapData<CompletedSale>((await api.post('/pos/sales', { ...body, payments }, { headers: { 'x-idempotency-key': key } })).data),
    onSuccess: () => {
      void queryClient.invalidateQueries({ queryKey: posKeys.all });
      void queryClient.invalidateQueries({ queryKey: invoiceKeys.all });
      void queryClient.invalidateQueries({ queryKey: productKeys.all });
      void queryClient.invalidateQueries({ queryKey: ['finance-overview'] });
    },
  });
}

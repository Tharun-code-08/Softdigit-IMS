import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { unwrapData } from '@/lib/envelope';
import { dashboardKeys, invoiceKeys, paymentKeys, productKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import type { TillDraft, TillLine, TillPayment } from '@/lib/pos/till';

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
  /** Cash handed back for returns; already taken off `expectedCash`. */
  cashRefunds?: string;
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

/** Exactly what `POST /pos/sales` takes; kept with the save's key until the server answers. */
export type SaleRequest = SaleBody & { payments: TillPayment[]; amountReceived?: number };

/** A sale sent to the server, with what the screen shows of it while its end is not known. */
export type HeldSale = {
  request: SaleRequest;
  /** The cart it was made from, to put it back if the server will not take it. */
  form: TillDraft;
  summary: {
    total: number;
    currency: string | null;
    customer: string;
    lines: { label: string; quantity: string }[];
    change: number | null;
  };
};

/** Completes the sale; the key makes a retry return the sale already made. */
export async function postSale(request: SaleRequest, key: string): Promise<CompletedSale> {
  return unwrapData<CompletedSale>((await api.post('/pos/sales', request, { headers: idempotencyHeaders(key) })).data);
}

/** The till's preview says whether a shift is needed and what is in stock: asked again after either may have changed. */
export function refreshTillPreview(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['document-preview', '/pos/sales/preview'] });
}

/** Everything a sale changes. */
export function useRefreshAfterSale() {
  const queryClient = useQueryClient();
  return () => {
    void refreshTillPreview(queryClient);
    // 'store-closings': the closing of the day (hooks/use-store-closing, which takes the keys of the till from here).
    const shown = [posKeys.all, invoiceKeys.all, productKeys.all, paymentKeys.lists(), dashboardKeys.all, ['store-closings'], ['finance-overview'], ['party-finance'], ['statement']];
    for (const queryKey of shown) void queryClient.invalidateQueries({ queryKey });
  };
}

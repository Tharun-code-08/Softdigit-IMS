import { useCallback } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { shiftList, shiftOne, tillProfiles, tillSale, tillSales } from '@/contracts/till';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { answerOf, checked } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { rereadRecord } from '@/lib/kit/reread';
import { listQuery, readPage } from '@/lib/paged';
import type { CountBody } from '@/lib/pos/cash-count';
import { closingKeys, dashboardKeys, invoiceKeys, MONEY_FIGURES, paymentKeys, posKeys, productKeys, reportKeys, searchKeys } from '@/lib/query-keys';
import { idempotencyHeaders } from '@/lib/save-once';
import type { ServerLine, ServerTotals } from '@/hooks/use-document-preview';
import type { TillDraft, TillLine, TillPayment } from '@/lib/pos/till';
import { tillSalesQuery, toTillSale, type TillSale, type TillSalesAsked } from '@/lib/pos/till-sales';
import { useAuthStore } from '@/store/authStore';

export { posKeys };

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
  openedById: string;
  closedById: string | null;
  openedByName: string | null;
  closedByName: string | null;
  posProfile?: { name: string } | null;
};

/** The shop's active tills (till profiles), the default first. */
export function useTills(shopId: string) {
  return useQuery({
    queryKey: posKeys.tills(shopId),
    queryFn: async () => {
      const { data } = await api.get('/pos/profiles', { params: { shopId } });
      checked(tillProfiles, data);
      const rows = unwrapData<Till[]>(data);
      return (Array.isArray(rows) ? rows : []).filter((t) => t.isActive);
    },
    enabled: !!shopId,
    subscribed: useInFront(posKeys.tills(shopId)),
    retry: false,
  });
}

async function readShifts(shopId: string, status?: 'OPEN' | 'CLOSED'): Promise<Shift[]> {
  const { data } = await api.get('/pos/shifts', { params: { shopId, ...(status ? { status } : {}) } });
  checked(shiftList, data);
  const rows = unwrapData<Shift[]>(data);
  return Array.isArray(rows) ? rows : [];
}

export function useShifts(shopId: string, status?: 'OPEN' | 'CLOSED', { staleTime }: { staleTime?: number } = {}) {
  return useQuery({
    queryKey: posKeys.shifts(shopId, status),
    queryFn: () => readShifts(shopId, status),
    enabled: !!shopId,
    subscribed: useInFront(posKeys.shifts(shopId, status)),
    retry: false,
    ...(staleTime === undefined ? {} : { staleTime }),
  });
}

/** Coming back to a Home asks for nothing that is newer. What was sold on this phone is asked for at once (`useRefreshAfterSale`). */
const HOME_FRESH_MS = 60_000;
/** The open shift that this person has opened in a shop: whoever did stands at its till. `shopId` '': nothing is asked for. */
export function useMyShift(shopId: string): Shift | null {
  const me = useAuthStore((state) => state.user?.id);
  const open = useShifts(shopId, 'OPEN', { staleTime: HOME_FRESH_MS }).data;
  return open?.find(({ openedById }) => openedById === me) ?? null;
}

/** The shift of one till among the open ones. `tillId` null: the shop sells without tills of its own. */
export const shiftOf = (open: readonly Shift[] | null | undefined, tillId: string | null): Shift | null => open?.find(({ posProfileId }) => (posProfileId ?? null) === tillId) ?? null;

/** Reads the open shifts of a shop anew. */
export const rereadOpenShifts = (queryClient: QueryClient, shopId: string) => rereadRecord(queryClient, posKeys.shifts(shopId, 'OPEN'), () => readShifts(shopId, 'OPEN'));

/** Reads one shift anew, also once it is closed: then it is no longer among the open ones. */
export async function rereadShift(queryClient: QueryClient, shopId: string, id: string): Promise<Shift | null> {
  const open = posKeys.shifts(shopId, 'OPEN');
  // Its answer can be from before.
  await queryClient.cancelQueries({ queryKey: open, exact: true });
  const shift = await rereadRecord(queryClient, posKeys.shift(id), async () => answerOf(shiftOne, (await api.get(`/pos/shifts/${id}`)).data) as Shift);
  queryClient.setQueryData<Shift[]>(open, (shifts) => shifts?.flatMap((one) => (one.id !== id ? [one] : shift?.status === 'OPEN' ? [shift] : [])));
  return shift;
}

type Headers = Record<string, string>;
/** The steps of a shift, for hooks/use-step. A till has one open shift at most, so the server refuses a second one. */
export const openShift = async (shopId: string, tillId: string | null, openingCash: number, headers: Headers): Promise<Shift> =>
  answerOf(shiftOne, (await api.post('/pos/shifts', { shopId, ...(tillId ? { posProfileId: tillId } : {}), openingCash }, { headers })).data) as Shift;
export const closeShift = async (id: string, count: CountBody, headers: Headers): Promise<Shift> => answerOf(shiftOne, (await api.post(`/pos/shifts/${id}/close`, count, { headers })).data) as Shift;

/** The bills of the till on one day, the newest first. Only with `till-sales` (`useServerCan`): an older server has no such list. */
export function useTillSales(asked: TillSalesAsked, enabled: boolean) {
  const params = tillSalesQuery(asked);
  return usePagedList<TillSale>({ queryKey: [...posKeys.sales(params), 'pages'], path: '/pos/sales', params, sizeParam: 'take', map: toTillSale, contract: tillSales, rowId: ({ id }) => id, enabled: enabled && !!asked.shopId });
}

/** The last bills of a day, for the Home. Not under the key of their list, which begins with a longer page. */
export function useLastTillSales(asked: TillSalesAsked, { most, enabled }: { most: number; enabled: boolean }): TillSale[] {
  const queryKey = [...posKeys.sales(tillSalesQuery(asked)), 'last', most];
  const { data } = useQuery({
    queryKey,
    queryFn: async () => {
      const { data: body } = await api.get('/pos/sales', { params: listQuery({ params: tillSalesQuery(asked), sizeParam: 'take', pageSize: most }, null) });
      checked(tillSales, body);
      return readPage(body, toTillSale, null).items;
    },
    enabled: enabled && !!asked.shopId,
    subscribed: useInFront(queryKey),
    staleTime: HOME_FRESH_MS,
  });
  return data ?? [];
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
  return answerOf(tillSale, (await api.post('/pos/sales', request, { headers: idempotencyHeaders(key) })).data) as CompletedSale;
}

/** The till's preview says whether a shift is needed and what is in stock: asked again after either may have changed. */
export function refreshTillPreview(queryClient: QueryClient): Promise<void> {
  return queryClient.invalidateQueries({ queryKey: ['document-preview', '/pos/sales/preview'] });
}

/** After a shift was opened or closed: the till, which may need one to sell, and the store day it belongs to. */
export function useRefreshShifts(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    void refreshTillPreview(queryClient);
    for (const queryKey of [posKeys.all, closingKeys.all]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

/** Everything a sale changes. */
export function useRefreshAfterSale() {
  const queryClient = useQueryClient();
  return () => {
    void refreshTillPreview(queryClient);
    const shown = [posKeys.all, invoiceKeys.all, productKeys.all, paymentKeys.lists(), dashboardKeys.all, closingKeys.all, reportKeys.all, ...MONEY_FIGURES, searchKeys.all];
    for (const queryKey of shown) void queryClient.invalidateQueries({ queryKey });
  };
}

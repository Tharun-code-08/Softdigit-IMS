import { useCallback } from 'react';
import { useQuery, useQueryClient, type QueryClient } from '@tanstack/react-query';
import { api } from '@/api/client';
import { closingList } from '@/contracts/books';
import { useInFront } from '@/hooks/use-in-front';
import type { Shift } from '@/hooks/use-pos';
import { checked } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { rereadRecord } from '@/lib/kit/reread';
import type { CountBody } from '@/lib/pos/cash-count';
import { closingKeys, MONEY_FIGURES, posKeys } from '@/lib/query-keys';

export { closingKeys };

export type ClosingStatus = 'DRAFT' | 'PENDING_APPROVAL' | 'APPROVED' | 'REJECTED' | 'COMPLETED';

/** What a store day says of a till shift that was opened on it. */
export type DayShift = Pick<Shift, 'id' | 'status' | 'posProfile' | 'openingCash' | 'openedAt' | 'closedAt' | 'expectedCash' | 'actualCash' | 'variance' | 'varianceReason'>;

/** A store day. Before it is submitted the takings and the expected cash are the server's live figures. */
export type Closing = {
  id: string;
  shopId: string;
  closingDate: string;
  status: ClosingStatus;
  openingCash: string;
  cashSales: string;
  /** Cash handed back for returns that day; already taken off `expectedCash`. */
  cashRefunds?: string;
  /** Cash expenses, and suppliers that were paid from the drawer; already taken off `expectedCash`. */
  cashExpenses?: string;
  expectedCash: string;
  actualCash: string | null;
  variance: string;
  varianceReason: string | null;
  paymentTotals: Record<string, number> | null;
  submittedById: string | null;
  rejectionReason: string | null;
  shifts: DayShift[];
};

export type DaySummary = {
  date: string;
  sales: { invoices: number; total: string; tax: string; creditNotes: number; credited: string; net: string };
  takings: { byMethod: Record<string, number>; cash: string; total: string };
  /** Money given back for returns that day, by method. */
  handedBack?: { byMethod: Record<string, number>; cash: string; total: string };
};

async function readDays(shopId: string): Promise<Closing[]> {
  const { data } = await api.get('/store-closings', { params: { shop_id: shopId } });
  checked(closingList, data);
  const rows = unwrapData<Closing[]>(data);
  return Array.isArray(rows) ? rows : [];
}

/** The store days of a shop, the newest first. */
export function useClosings(shopId: string) {
  return useQuery({ queryKey: closingKeys.list(shopId), queryFn: () => readDays(shopId), enabled: !!shopId, subscribed: useInFront(closingKeys.list(shopId)), retry: false });
}

/** Reads the days of this shop anew. The server has no address for a single one. */
export const rereadDays = (queryClient: QueryClient, shopId: string) => rereadRecord(queryClient, closingKeys.list(shopId), () => readDays(shopId));

/** The day's sales and money taken (needs report:view). */
export function useDaySummary(shopId: string, date: string, enabled: boolean) {
  return useQuery({
    queryKey: closingKeys.summary(shopId, date),
    queryFn: async () => unwrapData<DaySummary>((await api.get('/pos/day-summary', { params: { shopId, date } })).data),
    enabled: enabled && !!shopId,
    subscribed: useInFront(closingKeys.summary(shopId, date)),
    retry: false,
  });
}

/**
 * Starts the store day of today, or answers with it where it has been started. `openingCash` null: the cash that was counted last. Sent without a key, as a shop
 * has one day for each date however often it is started: under a key kept from yesterday the server would give back the day of yesterday.
 */
export const startDay = async (shopId: string, openingCash: number | null): Promise<Closing> =>
  unwrapData<Closing>((await api.post('/store-closings', { shopId, ...(openingCash === null ? {} : { openingCash }) })).data);

type Headers = Record<string, string>;
/** The steps of a store day, for hooks/use-step. The server asks "Confirm it’s you" before it is approved or completed. */
export const submitDay = (id: string, count: CountBody, headers: Headers) => api.post(`/store-closings/${id}/submit`, count, { headers });
export const approveDay = (id: string, headers: Headers) => api.post(`/store-closings/${id}/approve`, undefined, { headers });
/** It is counted again. */
export const sendDayBack = (id: string, reason: string, headers: Headers) => api.post(`/store-closings/${id}/reject`, { reason }, { headers });
/** Posts what the cash was over or short. */
export const completeDay = (id: string, headers: Headers) => api.post(`/store-closings/${id}/complete`, undefined, { headers });

/** After a step of a store day: its figures, the till, where no shift can be opened on a day that is counted, and the books. */
export function useRefreshClosing(): () => void {
  const queryClient = useQueryClient();
  return useCallback(() => {
    for (const queryKey of [closingKeys.all, posKeys.all, ...MONEY_FIGURES]) void queryClient.invalidateQueries({ queryKey });
  }, [queryClient]);
}

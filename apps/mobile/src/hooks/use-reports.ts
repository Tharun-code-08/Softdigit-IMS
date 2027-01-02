import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { dashboard } from '@/contracts/start';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useWholeList } from '@/hooks/use-whole-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { answerOf } from '@/lib/answer-check';
import { unwrapData } from '@/lib/envelope';
import { summaryQuery, toPeriod } from '@/lib/home/blocks';
import { figuresRefused } from '@/lib/home-figures';
import { reportKeys } from '@/lib/query-keys';
import type { Days } from '@/lib/report-days';
import { readReport, REPORT_ROWS, type ReportPage } from '@/lib/report-page';
import { DAY_ROWS, readAgeing, readDayRows, readShopRows, toDayRow, type Ageing, type AgeBand, type AgeingRow, type DayRow, type ShopSales } from '@/lib/sales-reports';
import {
  deadStockSums, placeOf, profitSums, reorderSums, toDeadStockRow, toMovementRow, toProfitRow, toReorderRow,
  type DeadStockRow, type DeadStockSums, type MovementRow, type ProfitRow, type ProfitSums, type ReorderRow, type ReorderSums,
} from '@/lib/stock-reports';

/** The reports on stock and sales. `shopId`: '' for every shop that the person may see. The sums stand in `first`. */

const readDeadStock = readReport(deadStockSums);
/** What nothing was sold of for 90 days, the most money first. */
export function useDeadStockReport(shopId: string) {
  return usePagedList<DeadStockRow, ReportPage<DeadStockRow, DeadStockSums>>({
    queryKey: [...reportKeys.deadStock({ shopId }), 'pages'],
    path: '/reports/dead-stock',
    params: { shop_id: shopId, sort_by: 'stockValue' },
    pageSize: REPORT_ROWS,
    map: toDeadStockRow,
    read: readDeadStock,
    rowId: placeOf,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

const readReorder = readReport(reorderSums);
/** What to order next, the most urgent first, by what was sold in these days. It is worked out for one shop; without one the server takes the home shop. */
export function useReorderReport(shopId: string, { from, to }: Days) {
  return usePagedList<ReorderRow, ReportPage<ReorderRow, ReorderSums>>({
    queryKey: [...reportKeys.reorder({ shopId, from, to }), 'pages'],
    path: '/reports/reorder-intelligence',
    params: { shop_id: shopId, sort_by: 'urgency', date_from: from, date_to: to },
    pageSize: REPORT_ROWS,
    map: toReorderRow,
    read: readReorder,
    rowId: placeOf,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

const readProfit = readReport(profitSums);
/** What each product has brought in these days, the most profit first. */
export function useProfitabilityReport(shopId: string, { from, to }: Days) {
  return usePagedList<ProfitRow, ReportPage<ProfitRow, ProfitSums>>({
    queryKey: [...reportKeys.profitability({ shopId, from, to }), 'pages'],
    path: '/reports/product-profitability',
    params: { shop_id: shopId, sort_by: 'profit', date_from: from, date_to: to },
    pageSize: REPORT_ROWS,
    map: toProfitRow,
    read: readProfit,
    rowId: placeOf,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

/** What left the shelf most in these days. The server sends the first 100 and no more. */
export function useFastMovingReport(shopId: string, { from, to }: Days) {
  const queryKey = reportKeys.fastMoving({ shopId, from, to });
  const query = useQuery({
    queryKey,
    subscribed: useInFront(queryKey),
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/reports/fast-moving', { params: { limit: REPORT_ROWS, date_from: from, date_to: to, ...(shopId ? { shop_id: shopId } : {}) } })).data);
      return Array.isArray(rows) ? rows.map(toMovementRow) : [];
    },
    staleTime: QUERY_STALE_TIME.lists,
  });
  return useWholeList<MovementRow>(query, query.data ?? [], ({ productCode }) => productCode);
}

/**
 * What is made of bills is read anew each time its page comes to the front: a new bill, a credit note and an order each have other lists read again, and this is opened now
 * and then only.
 */
const ALWAYS_NEW = 0;

/** What was sold and ordered in these days, as Home has it for today. `refused`: why this person gets none, in the server's words. */
export function useSalesFigures(shopId: string, { from, to }: Days) {
  const queryKey = reportKeys.sales({ shopId, from, to });
  const query = useQuery({
    queryKey,
    subscribed: useInFront(queryKey),
    queryFn: async () => {
      const answer = answerOf(dashboard, (await api.get('/dashboard/summary', { params: summaryQuery(shopId, { from, to }) })).data);
      return { period: toPeriod(answer.period), currency: answer.baseCurrency ?? null };
    },
    staleTime: ALWAYS_NEW,
  });
  return { ...query, refused: figuresRefused(query.error) };
}

/** The same day by day, shop by shop and currency by currency, the newest first. Only with the plan that has these reports. */
export function useDailySales(shopId: string, { from, to }: Days, enabled: boolean) {
  return usePagedList<DayRow>({
    queryKey: [...reportKeys.sales({ shopId, from, to }), 'days', 'pages'],
    path: '/reports/enterprise',
    params: { type: 'daily-sales', shop_id: shopId, date_from: from, date_to: to },
    pageSize: DAY_ROWS,
    map: toDayRow,
    read: readDayRows,
    rowId: ({ key }) => key,
    enabled,
    staleTime: ALWAYS_NEW,
  });
}

/** What each shop has sold in these days, the most first. Always all the shops that the person may see. */
export function useShopSales({ from, to }: Days, enabled: boolean) {
  const queryKey = reportKeys.shopSales({ from, to });
  const query = useQuery({
    queryKey,
    subscribed: useInFront(queryKey),
    queryFn: async () => readShopRows((await api.get('/reports/enterprise', { params: { type: 'store-comparison', date_from: from, date_to: to } })).data),
    enabled,
    staleTime: ALWAYS_NEW,
  });
  return useWholeList<ShopSales>(query, query.data ?? [], ({ key }) => key);
}

/** How long goods have been lying there, by their last movement: the sums of each age, and the oldest rows. `band`: only one age. */
export function useStockAgeing(shopId: string, band?: AgeBand) {
  const queryKey = reportKeys.ageing({ shopId, band });
  const query = useQuery({
    queryKey,
    subscribed: useInFront(queryKey),
    queryFn: async (): Promise<Ageing> => readAgeing((await api.get('/reports/inventory-aging', { params: { ...(shopId ? { shop_id: shopId } : {}), ...(band ? { bucket: band } : {}) } })).data),
    staleTime: QUERY_STALE_TIME.lists,
  });
  return { list: useWholeList<AgeingRow>(query, query.data?.rows ?? [], ({ key }) => key), bands: query.data?.bands ?? null };
}

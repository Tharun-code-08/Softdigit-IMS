import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { useWholeList } from '@/hooks/use-whole-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { companyToday } from '@/lib/kit/clock';
import { reportKeys } from '@/lib/query-keys';
import { readReport, REPORT_ROWS, type ReportPage } from '@/lib/report-page';
import {
  deadStockSums, lastDays, placeOf, profitSums, reorderSums, toDeadStockRow, toMovementRow, toProfitRow, toReorderRow,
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
/** What to order next, the most urgent first. It is worked out for one shop; without one the server takes the home shop. */
export function useReorderReport(shopId: string) {
  return usePagedList<ReorderRow, ReportPage<ReorderRow, ReorderSums>>({
    queryKey: [...reportKeys.reorder({ shopId }), 'pages'],
    path: '/reports/reorder-intelligence',
    params: { shop_id: shopId, sort_by: 'urgency' },
    pageSize: REPORT_ROWS,
    map: toReorderRow,
    read: readReorder,
    rowId: placeOf,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

const readProfit = readReport(profitSums);
/** What each product has brought in the last 90 days, the most profit first. */
export function useProfitabilityReport(shopId: string) {
  const { from, to } = lastDays(companyToday());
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

/** What left the shelf most in the last 90 days. The server sends the first 100 and no more. */
export function useFastMovingReport(shopId: string) {
  const { from, to } = lastDays(companyToday());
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

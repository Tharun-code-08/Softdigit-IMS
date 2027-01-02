import { usePagedList } from '@/hooks/use-paged-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { toLowStockRow, type LowStockRow } from '@/lib/low-stock';
import { reportKeys } from '@/lib/query-keys';
import { readReport, type ReportPage } from '@/lib/report-page';
import { placeOf } from '@/lib/stock-reports';

const readLowStock = readReport(() => null);

/** What is at or below its minimum, counted as on Home: once for each shop that keeps it, and also where nothing is left. `shopId`: '' for every shop that the person may see. */
export function useLowStock({ shopId, search }: { shopId: string; search?: string }) {
  return usePagedList<LowStockRow, ReportPage<LowStockRow, null>>({
    queryKey: [...reportKeys.lowStock({ shopId, search }), 'pages'],
    path: '/reports/low-stock',
    // Without a page the server sends all rows at once, and another kind of answer.
    params: { page: 1, shop_id: shopId, q: search },
    map: toLowStockRow,
    read: readLowStock,
    rowId: placeOf,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

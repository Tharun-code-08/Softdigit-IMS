import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePagedList } from '@/hooks/use-paged-list';
import { useServerCan } from '@/hooks/use-server-can';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { isClosedToAll } from '@/lib/apps/resolve';
import { unwrapData } from '@/lib/envelope';
import { toLowStockRow, type LowStockRow } from '@/lib/low-stock';
import { hasAnyPermission } from '@/lib/permissions';
import { reportKeys } from '@/lib/query-keys';
import { readReport, type ReportPage } from '@/lib/report-page';
import { placeOf } from '@/lib/stock-reports';
import { useAuthStore } from '@/store/authStore';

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

/**
 * What there is of one product in each shop that keeps it, and what is on its way, also where it is not low. Only for whoever sees the page "Low stock", and with a
 * server that says it of one product.
 */
export function useStockOf(productId: string): { rows: LowStockRow[] | undefined; /** As it is now, or without an answer as it was read last. Nothing where the server does not say it to this person. */ readAgain: () => Promise<LowStockRow[] | undefined> } {
  const user = useAuthStore((s) => s.user);
  const reports = useMobileConfig({ passive: true }).data?.modules.reports;
  const canSee = useServerCan('order-once') && hasAnyPermission(user, 'report:view', 'stock:read') && !(reports && isClosedToAll(reports));
  const queryKey = reportKeys.lowStockOf(productId);
  const { data, refetch } = useQuery({
    queryKey,
    queryFn: async () => (unwrapData<{ rows?: unknown[] }>((await api.get(`/reports/low-stock/${productId}`)).data).rows ?? []).map(toLowStockRow),
    enabled: canSee && productId !== '',
    staleTime: QUERY_STALE_TIME.lists,
    subscribed: useInFront(queryKey),
  });
  return {
    rows: data,
    readAgain: async () => {
      const answer = canSee ? await refetch() : null;
      return answer?.data;
    },
  };
}

import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { purchaseOrderList } from '@/contracts/purchase-order';
import type { DashboardSummary } from '@/hooks/use-dashboard';
import { useInFront } from '@/hooks/use-in-front';
import { checked } from '@/lib/answer-check';
import { outOfStockText, outText, type Count, type HomePlan, type StockCounts } from '@/lib/home/blocks';
import { readPage } from '@/lib/paged';
import { poKeys, reportKeys } from '@/lib/query-keys';
import { fieldsOf, figure, readReport } from '@/lib/report-page';

const FRESH_MS = 60_000;
type Asked = { shopId: string; enabled: boolean };
const ofShop = (shopId: string) => (shopId ? { shop_id: shopId } : {});
/** Null once it could not be read, also where an older number is still there: it would pass for that of now. */
const countOf = ({ data, isError }: { data: number | undefined; isError: boolean }): Count => (isError ? null : data);

const readLow = readReport((summary) => figure(fieldsOf(summary.bands)['Out of stock']));
const NO_ROW = () => ({});
/** How many are low, and how many of them are out: the total of the page "Low stock". */
function useLowStockCount({ shopId, enabled }: Asked) {
  const queryKey = [...reportKeys.lowStock({ shopId }), 'count'];
  return useQuery({
    queryKey,
    queryFn: async () => {
      const { total, summary } = readLow((await api.get('/reports/low-stock', { params: { page: 1, limit: 1, ...ofShop(shopId) } })).data, NO_ROW, 1);
      return { total: total ?? 0, out: summary };
    },
    enabled,
    staleTime: FRESH_MS,
    subscribed: useInFront(queryKey),
  });
}

/** How many orders have something still to come: the total of their list. */
function useToReceiveCount({ shopId, enabled }: Asked) {
  const params = { lifecycle: 'TO_RECEIVE', ...ofShop(shopId) };
  const queryKey = [...poKeys.list(params), 'count'];
  return useQuery({
    queryKey,
    queryFn: async () => {
      const { data } = await api.get('/purchase-orders', { params: { ...params, limit: 1 } });
      checked(purchaseOrderList, data);
      return readPage(data, NO_ROW, null).total ?? 0;
    },
    enabled,
    staleTime: FRESH_MS,
    subscribed: useInFront(queryKey),
  });
}

/** The numbers below "Stock" on the Home of Inventory. `summary`: the one answer that has all of them, which somebody without the right to see reports does not get. */
export function useStockCounts(plan: HomePlan, shopId: string, summary: { data: DashboardSummary | undefined; isError: boolean }): StockCounts {
  const low = useLowStockCount({ shopId, enabled: plan.lowStock === 'own' });
  const toReceive = useToReceiveCount({ shopId, enabled: plan.toReceive === 'own' });
  const { data } = summary;
  return {
    ...(plan.lowStock === 'own'
      ? { lowStock: countOf({ data: low.data?.total, isError: low.isError }), lowStockAbout: low.data && outText(low.data.out) }
      : { lowStock: data?.lowStockCount, lowStockAbout: data && outOfStockText(data.lowStockCount, data.lowStockProducts) }),
    toReceive: plan.toReceive === 'own' ? countOf(toReceive) : data?.pendingPO,
    drafts: data?.pendingGR,
    openOrders: data?.pendingSO,
  };
}

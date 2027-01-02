import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { useInFront } from '@/hooks/use-in-front';
import { usePagedList } from '@/hooks/use-paged-list';
import { QUERY_STALE_TIME } from '@/lib/constants';
import { unwrapData } from '@/lib/envelope';
import { readReport, type ReportPage } from '@/lib/report-page';
import { toStockMovement, type StockMovement } from '@/lib/stock-movements';
import { shopKey } from '@/lib/working-shop';
import { useAuthStore } from '@/store/authStore';
import { choiceOf, useWorkingShopStore } from '@/store/workingShopStore';

type Movement = StockMovement & { at: number };

/** Without a shop the answer of an older server hangs on the one that the person works in. */
function useShopOfAnswer(shopId: string | undefined) {
  const user = useAuthStore((state) => state.user);
  const choice = useWorkingShopStore((state) => choiceOf(state, user));
  return shopId ? null : shopKey(user, choice);
}

/** The movements of one product in the last 30 days, the oldest first, in one shop or in every shop that the person may see. For who may see reports. */
export function useStockLedger({ productId, shopId }: { productId: string; shopId?: string }) {
  const queryKey = ['reports', 'stock-ledger', { productId, shopId }, useShopOfAnswer(shopId)];
  return useQuery({
    queryKey,
    queryFn: async () => {
      const rows = unwrapData<unknown>((await api.get('/reports/stock-ledger', { params: { product_id: productId, ...(shopId ? { shop_id: shopId } : { all_shops: 'true' }) } })).data);
      return Array.isArray(rows) ? rows.map(toStockMovement) : [];
    },
    enabled: !!productId,
    subscribed: useInFront(queryKey),
  });
}

const readMovements = readReport(() => null);

/** Every movement between two days, the newest first, page by page. `shopId`: '' for every shop that the person may see. `productId`: left out for all products. */
export function useStockMovements({ productId, shopId, from, to, search }: { productId?: string; shopId: string; from: string; to: string; search?: string }) {
  return usePagedList<Movement, ReportPage<Movement, null>>({
    queryKey: ['reports', 'stock-ledger', { productId, shopId, from, to, search }, useShopOfAnswer(shopId), 'pages'],
    path: '/reports/stock-ledger',
    // Without a page the server sends all of them, the oldest first.
    params: { page: 1, product_id: productId, shop_id: shopId, all_shops: shopId ? undefined : true, date_from: from, date_to: to, q: search },
    map: (raw) => ({ ...toStockMovement(raw), at: 0 }),
    read: readMovements,
    rowId: ({ id }) => id,
    staleTime: QUERY_STALE_TIME.lists,
  });
}

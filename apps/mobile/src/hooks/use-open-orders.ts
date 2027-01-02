import { purchaseOrderList, type PurchaseOrderAnswer } from '@/contracts/purchase-order';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { usePurchaseOrder, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useNoAnswer, useWorkCopy } from '@/hooks/use-work-copy';
import { NO_SIGNAL_WORDS, SLOW_WORDS } from '@/lib/errors';
import { useIsOnline } from '@/lib/network';
import { poKeys } from '@/lib/query-keys';
import type { OrderToReceive } from '@/lib/receipt-form';
import { isNetworkError } from '@/lib/saved-products';
import { openOrdersIn } from '@/lib/work-copy';

export type OpenOrder = { id: string; poNumber: string; supplier: string; lifecycleStatus: string; poDate: string };

const toOrder = (raw: unknown): OpenOrder => {
  const o = raw as PurchaseOrderAnswer;
  return {
    id: String(o.id ?? ''),
    poNumber: String(o.poNumber ?? ''),
    supplier: String(o.supplier ?? ''),
    lifecycleStatus: String(o.lifecycleStatus ?? ''),
    poDate: String(o.poDate ?? ''),
  };
};
const orderId = (order: OpenOrder) => order.id;

function useOrdersIn(lifecycle: 'CONFIRMED' | 'PARTIALLY_RECEIVED', shopId: string, search: string, enabled: boolean): PagedList<OpenOrder> {
  const filters = { shopId, search: search || undefined, lifecycle };
  return usePagedList<OpenOrder>({
    queryKey: [...poKeys.list(filters), 'pages'],
    path: '/purchase-orders',
    params: { shop_id: shopId, search: search || undefined, lifecycle },
    pageSize: 20,
    map: toOrder,
    contract: purchaseOrderList,
    rowId: orderId,
    enabled: enabled && !!shopId,
  });
}

/**
 * Every order of a shop that goods can still be received against, to the end and searchable. The
 * server filters one state at a time, so the two lists are read side by side: part-received first. Without an answer it is made
 * of the orders that are on the phone, and `savedAt` is when those were read.
 */
export function useOpenOrders(shopId: string, search: string, enabled = true): PagedList<OpenOrder> & { savedAt: number | null } {
  const isOnline = useIsOnline();
  const { copy } = useWorkCopy();
  const partly = useOrdersIn('PARTIALLY_RECEIVED', shopId, search, enabled);
  const open = useOrdersIn('CONFIRMED', shopId, search, enabled);
  const rows = [...partly.rows, ...open.rows];
  const loading = !rows.length && (partly.view === 'loading' || open.view === 'loading');
  const failed = !rows.length && (partly.view === 'error' || open.view === 'error');
  // One list came and the other did not: what is shown is only part of the open orders, and says so.
  const partFailed = !!rows.length && (partly.view === 'error' || open.view === 'error');
  const error = partly.error ?? open.error;
  // A phone that knows of no connection need not wait until it has tried.
  const isUnanswered = enabled && ((failed && (error === NO_SIGNAL_WORDS || error === SLOW_WORDS)) || (loading && !isOnline));
  const kept = isUnanswered ? copy.get('orders') : undefined;
  const list: PagedList<OpenOrder> = {
    rows,
    rowId: orderId,
    total: partly.total != null && open.total != null ? partly.total + open.total : null,
    view: loading ? 'loading' : failed ? 'error' : rows.length ? 'rows' : 'empty',
    error,
    refreshFailed: partFailed || partly.refreshFailed || open.refreshFailed,
    moreFailed: partly.moreFailed || open.moreFailed,
    loadingMore: partly.loadingMore || open.loadingMore,
    refreshing: partly.refreshing || open.refreshing,
    pulled: partly.pulled || open.pulled,
    loadMore: () => {
      partly.loadMore();
      open.loadMore();
    },
    retryMore: () => {
      if (partly.moreFailed) partly.retryMore();
      if (open.moreFailed) open.retryMore();
    },
    refresh: () => {
      partly.refresh();
      open.refresh();
    },
  };
  if (!kept) return { ...list, savedAt: null };
  const here = openOrdersIn(kept.rows, { shopId, search });
  return { ...list, rows: here, total: here.length, view: here.length ? 'rows' : 'empty', refreshFailed: false, moreFailed: false, savedAt: kept.readAt };
}

/** What the receipt form reads of an order, from the server or from the phone. */
export type ReceivedOrder = OrderToReceive & Pick<PurchaseOrder, 'poNumber' | 'lifecycleStatus'> & { status: string; shop?: { shopName: string } };

/**
 * The order that goods are received against: the server's, or that of the phone while there is no answer. `savedAt`: then, when it was read. What has come in
 * since is not in it. `isError`: there is none at all.
 */
export function useOrderToReceive(id: string): { order: ReceivedOrder | undefined; savedAt: number | null; isError: boolean; error: unknown } {
  const query = usePurchaseOrder(id);
  const { copy } = useWorkCopy();
  const { data, dataUpdatedAt, error, failureReason } = query;
  const isUnanswered = useNoAnswer(query, id);
  const isOld = data !== undefined && isNetworkError(failureReason ?? error);
  const orders = isUnanswered || isOld ? copy.get('orders') : undefined;
  const kept = orders?.rows.find((order) => order.id === id);
  // What was read while the app is open can be older than the copy.
  if (orders && kept && (!data || orders.readAt > dataUpdatedAt)) return { order: kept, savedAt: orders.readAt, isError: false, error: null };
  return { order: data, savedAt: isOld ? dataUpdatedAt : null, isError: query.isError && data === undefined, error };
}

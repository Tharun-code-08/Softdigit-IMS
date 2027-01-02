import { purchaseOrderList, type PurchaseOrderAnswer } from '@/contracts/purchase-order';
import { usePagedList, type PagedList } from '@/hooks/use-paged-list';
import { poKeys } from '@/lib/query-keys';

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
 * server filters one state at a time, so the two lists are read side by side: part-received first.
 */
export function useOpenOrders(shopId: string, search: string, enabled = true): PagedList<OpenOrder> {
  const partly = useOrdersIn('PARTIALLY_RECEIVED', shopId, search, enabled);
  const open = useOrdersIn('CONFIRMED', shopId, search, enabled);
  const rows = [...partly.rows, ...open.rows];
  const loading = !rows.length && (partly.view === 'loading' || open.view === 'loading');
  const failed = !rows.length && (partly.view === 'error' || open.view === 'error');
  // One list came and the other did not: what is shown is only part of the open orders, and says so.
  const partFailed = !!rows.length && (partly.view === 'error' || open.view === 'error');
  return {
    rows,
    rowId: orderId,
    total: partly.total != null && open.total != null ? partly.total + open.total : null,
    view: loading ? 'loading' : failed ? 'error' : rows.length ? 'rows' : 'empty',
    error: partly.error ?? open.error,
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
}

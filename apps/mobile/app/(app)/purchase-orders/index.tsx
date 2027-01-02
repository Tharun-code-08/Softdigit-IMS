import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useListAddress } from '@/hooks/use-list-address';
import { usePurchaseOrderList, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { formatDate, formatMoney } from '@/lib/format';
import { ID } from '@/lib/kit/address';
import { documentStatus } from '@/lib/kit/document-status';
import { parsePoRemarks } from '@/lib/po-document';
import { savedOrderTotals } from '@/lib/po-form';
import { ORDER_FILTERS, orderChips, orderFilter } from '@/lib/purchase-order-list';

/** The same amount the order's own page shows, GST included. */
const grossTotal = ({ items, remarks, totalValue }: PurchaseOrder) => savedOrderTotals(items, parsePoRemarks(remarks).document, totalValue).grossTotal;

/** Procurement › Purchase orders. */
export default function PurchaseOrdersScreen() {
  const canCreate = useCanMake('purchase-orders');
  const knowsToReceive = useServerCan('orders-to-receive');
  // Home names the shop that its number is of.
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: ORDER_FILTERS, shop: ID });
  const shop = useListShop(true, asked.shop);
  const status = orderFilter(asked.status, knowsToReceive);
  const list = usePurchaseOrderList({ shopId: shop.shopId, lifecycle: status, search: asked.search });

  return (
    <PermissionGate permission="purchase_order:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the purchase orders"
          part={JSON.stringify(asked)}
          search={{ value: asked.search, placeholder: 'Search PO number or supplier', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'document-text-outline', title: 'No purchase orders yet', message: 'An order says what you want from a supplier. Goods are received against it.' }}
          add={canCreate ? { label: 'New order', onPress: () => router.push('/purchase-orders/new' as Href) } : null}
          shown={shop.shown}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(po) => (
            <OpenCard
              title={`${po.poNumber} · ${po.oneTimeSupplierName ? `${po.oneTimeSupplierName} (one-time)` : po.supplier}`}
              about={[formatDate(po.poDate), formatMoney(grossTotal(po), po.currency), shop.nameOf(po.shopId, po.shop?.shopName)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('purchase-order', po.lifecycleStatus)]}
              hint="Opens the purchase order"
              onPress={() => router.push(`/purchase-orders/${po.id}` as Href)}
            />
          )}
        >
          <FilterChips options={orderChips(knowsToReceive)} value={status ?? ''} onChange={(status) => change({ status })} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

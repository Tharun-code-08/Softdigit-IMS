import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { usePurchaseOrderList, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { useListShop } from '@/hooks/use-shop-scope';
import { formatDate, formatMoney } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { parsePoRemarks } from '@/lib/po-document';
import { savedOrderTotals } from '@/lib/po-form';
import { useAuthStore } from '@/store/authStore';

/** How much of an order has come, as on the website. So `?status=CONFIRMED` are those to receive. */
const TABS = ['DRAFT', 'CONFIRMED', 'PARTIALLY_RECEIVED', 'FULLY_RECEIVED', 'CANCELLED'] as const;
const CHIPS = statusChips('purchase-order', TABS);

/** The same amount the order's own page shows, GST included. */
const grossTotal = ({ items, remarks, totalValue }: PurchaseOrder) => savedOrderTotals(items, parsePoRemarks(remarks).document, totalValue).grossTotal;

/** Procurement › Purchase orders. */
export default function PurchaseOrdersScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'purchase_order:create');
  const shop = useListShop();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = usePurchaseOrderList({ shopId: shop.shopId, lifecycle: asked.status, search: asked.search });

  return (
    <PermissionGate permission="purchase_order:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the purchase orders"
          part={JSON.stringify(asked)}
          search={{ value: asked.search, placeholder: 'Search PO number or supplier', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'document-text-outline', title: 'No purchase orders yet', message: 'An order says what you want from a supplier. Goods are received against it.' }}
          add={canCreate ? { label: 'New PO', onPress: () => router.push('/purchase-orders/new' as Href) } : null}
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
          <FilterChips options={CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

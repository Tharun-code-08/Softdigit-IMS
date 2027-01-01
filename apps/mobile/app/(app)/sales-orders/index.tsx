import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useSalesOrderList } from '@/hooks/use-sales-orders';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency, formatDate } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TABS = ['DRAFT', 'CONFIRMED', 'FULFILLED', 'CLOSED', 'CANCELLED'] as const;
const CHIPS = statusChips('sales-order', TABS);

/** Sales › Sales orders. */
export default function SalesOrdersScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'shop:write');
  const canSearch = useServerCan('document-search');
  const { listShopId, shops, across } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useSalesOrderList({ shopId: listShopId, status: asked.status, search: canSearch ? asked.search : undefined });

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the sales orders"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number or customer', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'cart-outline', title: 'No sales orders yet', message: 'An order says what a customer wants before the goods leave and the bill is made.' }}
          add={canCreate ? { label: 'New order', onPress: () => router.push('/sales-orders/new' as Href) } : null}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(order) => (
            <OpenCard
              title={`${order.soNumber} · ${order.customer?.customerName ?? 'Customer'}`}
              about={[formatDate(order.orderDate), formatCurrency(order.totalValue), across && shops.length > 1 ? order.shop?.shopName : null].filter(Boolean).join(' · ')}
              statuses={[documentStatus('sales-order', order.status)]}
              hint="Opens the order"
              onPress={() => router.push(`/sales-orders/${order.id}` as Href)}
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

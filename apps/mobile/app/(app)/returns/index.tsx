import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useCustomerReturnList } from '@/hooks/use-customer-returns';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency, formatDate } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Sales › Customer returns. */
export default function CustomerReturnsScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'shop:write');
  const canSearch = useServerCan('document-search');
  const { shops, listShopId, across } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useCustomerReturnList({ shopId: listShopId, search: asked.search });
  /** The rows of this list do not name their shop. */
  const shopOf = (shopId: string) => (across && shops.length > 1 ? shops.find(({ id }) => id === shopId)?.shopName : undefined);

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the customer returns"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number, customer or bill', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'return-down-back-outline', title: 'No customer returns yet', message: 'A return starts from the bill the goods were sold on. It puts them back into stock and gives the customer credit.' }}
          add={canCreate ? { label: 'New return', onPress: () => router.push('/returns/new' as Href) } : null}
          isFiltered={canSearch && isFiltered}
          onShowAll={showAll}
          renderItem={({ id, returnNumber, returnDate, totalValue, status, customer, reason, shopId }) => (
            <OpenCard
              title={`${returnNumber} · ${customer?.customerName ?? 'Customer'}`}
              about={[formatDate(returnDate), formatCurrency(totalValue), shopOf(shopId), reason].filter(Boolean).join(' · ')}
              statuses={[documentStatus('customer-return', status)]}
              hint="Opens the return"
              onPress={() => router.push(`/returns/${id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

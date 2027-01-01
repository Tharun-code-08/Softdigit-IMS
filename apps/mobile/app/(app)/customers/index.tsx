import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useCustomerList } from '@/hooks/use-customers';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { hasPermission } from '@/lib/permissions';
import { NOT_IN_USE } from '@/lib/supplier-form';
import { useAuthStore } from '@/store/authStore';

/** Sales › Customers, and Accounting › Parties. */
export default function CustomersScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'shop:write');
  const findsNumbers = useServerCan('document-search');
  const shop = useListShop();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useCustomerList({ shopId: shop.shopId, search: asked.search });

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the customers"
          part={JSON.stringify(asked)}
          search={{ value: asked.search, placeholder: findsNumbers ? 'Search by name, code or mobile' : 'Search by name or code', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'people-outline', title: 'No customers yet', message: 'Add whoever you sell to by name, to take their orders and to bill them.' }}
          add={canCreate ? { label: 'New customer', onPress: () => router.push('/customers/edit' as Href) } : null}
          shown={shop.shown}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, customerName, customerCode, phone, city, shop: of, isActive }) => (
            <OpenCard
              title={customerName}
              about={[customerCode, phone, city, shop.nameOf(of?.id, of?.shopName)].filter(Boolean).join(' · ')}
              statuses={isActive ? [] : [NOT_IN_USE]}
              hint="Opens the customer"
              onPress={() => router.push(`/customers/${id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

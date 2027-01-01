import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useSupplierList } from '@/hooks/use-suppliers';
import { hasPermission } from '@/lib/permissions';
import { NOT_IN_USE } from '@/lib/supplier-form';
import { useAuthStore } from '@/store/authStore';

/** Procurement › Suppliers, and Accounting › Parties. */
export default function SuppliersScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'supplier:write');
  const findsNumbers = useServerCan('document-search');
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useSupplierList({ search: asked.search });

  return (
    <PermissionGate permission="supplier:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the suppliers"
          part={JSON.stringify(asked)}
          search={{ value: asked.search, placeholder: findsNumbers ? 'Search by name, code or phone' : 'Search by name or code', onSearch: (search) => change({ search }) }}
          empty={{ icon: 'business-outline', title: 'No suppliers yet', message: 'Add whoever you buy from, to order from them and to record their bills.' }}
          add={canCreate ? { label: 'New supplier', onPress: () => router.push('/suppliers/edit' as Href) } : null}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, supplierName, supplierCode, contactPerson, city, isActive }) => (
            <OpenCard
              title={supplierName}
              about={[supplierCode, contactPerson, city].filter(Boolean).join(' · ')}
              statuses={isActive ? [] : [NOT_IN_USE]}
              hint="Opens the supplier"
              onPress={() => router.push(`/suppliers/${id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

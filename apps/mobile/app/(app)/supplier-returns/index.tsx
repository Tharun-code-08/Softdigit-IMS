import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { useSupplierReturnList } from '@/hooks/use-supplier-returns';
import { formatCurrency, formatDate } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Procurement › Supplier returns. A return is made from a posted goods receipt. */
export default function SupplierReturnsScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'shop:write');
  const canSearch = useServerCan('document-search');
  const shop = useListShop(canSearch);
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useSupplierReturnList({ shopId: shop.shopId, search: canSearch ? asked.search : undefined });

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the supplier returns"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number, supplier or receipt', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'arrow-undo-outline', title: 'No supplier returns yet', message: 'Goods go back to a supplier from the goods receipt that brought them in.' }}
          add={canCreate ? { label: 'New return', onPress: () => router.push('/supplier-returns/new' as Href) } : null}
          shown={shop.shown}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, returnNumber, returnDate, totalValue, status, supplier, goodsReceipt, shopId, shop: from }) => (
            <OpenCard
              title={`${returnNumber} · ${supplier?.supplierName ?? 'Supplier'}`}
              about={[formatDate(returnDate), formatCurrency(totalValue), goodsReceipt?.grNumber, shop.nameOf(shopId, from?.shopName)].filter(Boolean).join(' · ')}
              statuses={[documentStatus('supplier-return', status)]}
              hint="Opens the return"
              onPress={() => router.push(`/supplier-returns/${id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

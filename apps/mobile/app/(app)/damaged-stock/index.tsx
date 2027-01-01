import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useDamagedStockList } from '@/hooks/use-damaged-stock';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatDate } from '@/lib/format';
import { documentStatus } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

/** Stock › Damaged stock. The server has no filter for how a report stands. */
export default function DamagedStockScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'damage:create');
  const canSearch = useServerCan('document-search');
  const { shops, listShopId } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const list = useDamagedStockList({ shopId: listShopId, search: canSearch ? asked.search : undefined });
  const namesShops = shops.length > 1 && !listShopId;

  return (
    <PermissionGate permission="damage:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the damage reports"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number or product', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'warning-outline', title: 'No damaged stock reported', message: 'A report says what was damaged and why, and takes it out of stock.' }}
          add={canCreate ? { label: 'Report damage', onPress: () => router.push('/damaged-stock/new' as Href) } : null}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, damageNumber, product, damagedQuantity, reason, damageDate, status, shop }) => (
            <OpenCard
              title={`${damageNumber} · ${product?.description ?? 'Product'}`}
              about={[`${damagedQuantity} ${product?.uom ?? ''}`.trim(), reason, formatDate(damageDate), namesShops ? shop?.shopName : null].filter(Boolean).join(' · ')}
              statuses={[documentStatus('damage-report', status)]}
              hint="Opens the report"
              onPress={() => router.push(`/damaged-stock/${id}` as Href)}
            />
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

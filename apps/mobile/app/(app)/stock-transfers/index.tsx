import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { PermissionGate } from '@/components/PermissionGate';
import { TransferCard } from '@/components/TransferCard';
import { Screen } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useStockTransferList } from '@/hooks/use-stock-transfers';
import { statusChips } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TABS = ['DRAFT', 'POSTED'] as const;
const CHIPS = statusChips('stock-transfer', TABS);

/** Stock › Stock transfers. Each has two shops, so the list is of every shop that the person may see. */
export default function StockTransfersScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'stock_transfer:create');
  const canSearch = useServerCan('document-search');
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useStockTransferList({ status: asked.status, search: canSearch ? asked.search : undefined });

  return (
    <PermissionGate permission="stock_transfer:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the stock transfers"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number or shop', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'swap-horizontal-outline', title: 'No stock transfers yet', message: 'A transfer moves stock from one of your shops to another.' }}
          add={canCreate ? { label: 'New transfer', onPress: () => router.push('/stock-transfers/new' as Href) } : null}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={(transfer) => <TransferCard transfer={transfer} />}
        >
          <FilterChips options={CHIPS} value={asked.status ?? ''} onChange={(status) => change({ status })} />
        </ListPage>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 } });

import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useGoodsReceiptList } from '@/hooks/use-goods-receipts';
import { useListAddress } from '@/hooks/use-list-address';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useServerCan } from '@/hooks/use-server-can';
import { useShopScope } from '@/hooks/use-shop-scope';
import { formatCurrency, formatDate, humanizeCode } from '@/lib/format';
import { documentStatus, statusChips } from '@/lib/kit/document-status';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const TABS = ['DRAFT', 'POSTED'] as const;
const CHIPS = statusChips('goods-receipt', TABS);

/** Purchasing › Goods receipts. */
export default function GoodsReceiptsScreen() {
  const user = useAuthStore((s) => s.user);
  const isReadOnly = useReadOnlyPlan();
  const canCreate = !isReadOnly && hasPermission(user, 'goods_receipt:create');
  const canSearch = useServerCan('document-search');
  const { shops, listShopId } = useShopScope();
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS });
  const list = useGoodsReceiptList({ shopId: listShopId, status: asked.status, search: canSearch ? asked.search : undefined });
  const namesShops = shops.length > 1 && !listShopId;

  return (
    <PermissionGate permission="goods_receipt:read">
      <Screen style={styles.screen}>
        <ListPage
          list={list}
          about="the goods receipts"
          part={JSON.stringify(asked)}
          search={canSearch ? { value: asked.search, placeholder: 'Search by number or supplier', onSearch: (search) => change({ search }) } : undefined}
          empty={{ icon: 'enter-outline', title: 'No goods receipts yet', message: 'A receipt brings goods into stock, from a purchase order or bought outside one.' }}
          add={canCreate ? { label: 'New receipt', onPress: () => router.push('/goods-receipts/new' as Href) } : null}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, grNumber, supplierName, grDate, receiptSource, totalValue, status, shop }) => (
            <OpenCard
              title={`${grNumber} · ${supplierName}`}
              about={[formatDate(grDate), humanizeCode(receiptSource), formatCurrency(totalValue), namesShops ? shop?.shopName : null].filter(Boolean).join(' · ')}
              statuses={[documentStatus('goods-receipt', status)]}
              hint="Opens the receipt"
              onPress={() => router.push(`/goods-receipts/${id}` as Href)}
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

import { StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { PermissionGate } from '@/components/PermissionGate';
import { Screen } from '@/components/ui';
import { useCanMake } from '@/hooks/use-apps';
import { useGoodsReceiptList } from '@/hooks/use-goods-receipts';
import { useListAddress } from '@/hooks/use-list-address';
import { useServerCan } from '@/hooks/use-server-can';
import { useListShop } from '@/hooks/use-shop-scope';
import { formatCurrency, formatDate, humanizeCode } from '@/lib/format';
import { ID } from '@/lib/kit/address';
import { documentStatus, statusChips } from '@/lib/kit/document-status';

const TABS = ['DRAFT', 'POSTED'] as const;
const CHIPS = statusChips('goods-receipt', TABS);

/** Purchasing › Goods receipts. */
export default function GoodsReceiptsScreen() {
  const canCreate = useCanMake('goods-receipts');
  const canSearch = useServerCan('document-search');
  // Home names the shop that its number is of.
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', status: TABS, shop: ID });
  const shop = useListShop(true, asked.shop);
  const list = useGoodsReceiptList({ shopId: shop.shopId, status: asked.status, search: canSearch ? asked.search : undefined });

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
          shown={shop.shown}
          isFiltered={isFiltered}
          onShowAll={showAll}
          renderItem={({ id, grNumber, supplierName, grDate, receiptSource, totalValue, status, shopId, shop: from }) => (
            <OpenCard
              title={`${grNumber} · ${supplierName}`}
              about={[formatDate(grDate), humanizeCode(receiptSource), formatCurrency(totalValue), shop.nameOf(shopId, from?.shopName)].filter(Boolean).join(' · ')}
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

import { StyleSheet } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Statuses, Words } from '@/components/kit/Parts';
import { MovementList } from '@/components/MovementList';
import { PermissionGate } from '@/components/PermissionGate';
import { ProductSearch } from '@/components/ProductSearch';
import { showToastAction } from '@/components/Toast';
import { TransferCard } from '@/components/TransferCard';
import { Card, Muted, Screen, Title } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useShops } from '@/hooks/use-shops';
import { useStockTransferList } from '@/hooks/use-stock-transfers';
import { useStorageLocations, type StorageLocation } from '@/hooks/use-storage-locations';
import { useWarehouseInventory, type WarehouseStockRow } from '@/hooks/use-warehouse';
import { useWholeList } from '@/hooks/use-whole-list';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { atLevel, foundIn, isLow, shopStatus, stockText } from '@/lib/warehouses';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const TABS = ['stock', 'places', 'transfers', 'movements'] as const;
type Tab = (typeof TABS)[number];
const LABELS: Record<Tab, string> = { stock: 'Stock', places: 'Storage areas', transfers: 'Transfers', movements: 'Movements' };
/** What the address says of one tab. The search in one finds nothing in the next. */
const OF_ONE_TAB = { search: undefined, show: undefined, from: undefined, to: undefined };

/** One shop: what it holds, where things are put, and what moves. */
export default function WarehouseScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const shop = useShops().data?.find((one) => one.id === id);
  const { asked } = useListAddress({ tab: TABS }, ['tab']);
  const may: Record<Tab, boolean> = {
    stock: hasAnyPermission(user, 'report:view', 'stock:read'),
    places: hasPermission(user, 'storage_location:read'),
    transfers: hasPermission(user, 'stock_transfer:read'),
    movements: hasPermission(user, 'report:view'),
  };
  const tabs = TABS.filter((tab) => may[tab]);
  const open = tabs.find((tab) => tab === asked.tab) ?? tabs[0];

  return (
    <PermissionGate permission={['shop:read', 'store:read']}>
      <Screen style={styles.screen}>
        <Title>{shop?.shopName ?? 'Shop'}</Title>
        {shop ? <Muted style={styles.number}>{[`#${shop.shopNumber}`, shop.isActive ? null : shopStatus(false).label].filter(Boolean).join(' · ')}</Muted> : null}
        {tabs.length > 1 ? <FilterChips options={tabs.map((tab) => ({ value: tab, label: LABELS[tab] }))} value={open ?? ''} onChange={(tab) => (tab === open ? undefined : router.setParams({ ...OF_ONE_TAB, tab }))} keepsChosenInView /> : null}
        {open === 'stock' ? <Stock shopId={id} shopName={shop?.shopName ?? 'this shop'} /> : open === 'places' ? <Places shopId={id} /> : open === 'transfers' ? <Transfers shopId={id} /> : open === 'movements' ? <MovementList shopId={id} /> : null}
      </Screen>
    </PermissionGate>
  );
}

const productOf = ({ productId }: WarehouseStockRow) => productId;
const openProduct = (id: string) => router.push(`/products/${id}` as Href);
const LEVELS = ['low', 'out'] as const;
const LEVEL_CHIPS = [{ value: '', label: 'All' }, { value: 'low', label: 'Low stock' }, { value: 'out', label: 'Out of stock' }];
function Stock({ shopId, shopName }: { shopId: string; shopName: string }) {
  const query = useWarehouseInventory(shopId);
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search', show: LEVELS });
  const rows = query.data ?? [];
  const list = useWholeList(query, atLevel(foundIn(rows, asked.search), asked.show), productOf);
  /** A code of something that is not kept here says so first. */
  function found({ id, description }: { id: string; description: string }) {
    if (!query.data || rows.some(({ productId }) => productId === id)) openProduct(id);
    else showToastAction(`${description} is not kept in ${shopName}.`, { label: 'Open', onPress: () => openProduct(id) });
  }
  return (
    <ListPage
      list={list}
      about="the stock"
      part={JSON.stringify(asked)}
      shown={query.data ? stockText(rows) : undefined}
      isFiltered={isFiltered}
      onShowAll={showAll}
      empty={{ icon: 'cube-outline', message: 'No products are kept in this shop.' }}
      renderItem={(row) => (
        <OpenCard title={row.description || row.productCode} about={row.productCode} statuses={[{ label: [row.currentStock, row.uom].filter((part) => part !== '').join(' '), tone: isLow(row) ? 'warning' : 'success' }]} hint="Opens the product" onPress={() => openProduct(row.productId)} />
      )}
    >
      <ProductSearch search={asked.search} placeholder="Search by name or code" shopId={shopId} newIn={shopId} onSearch={(search) => change({ search })} onFound={found} />
      <FilterChips options={LEVEL_CHIPS} value={asked.show ?? ''} onChange={(show) => change({ show })} />
    </ListPage>
  );
}

const placeOf = ({ id }: StorageLocation) => id;
function Places({ shopId }: { shopId: string }) {
  const query = useStorageLocations(shopId);
  const list = useWholeList(query, query.data ?? [], placeOf);
  return (
    <ListPage
      list={list}
      about="the storage areas"
      part=""
      empty={{ icon: 'grid-outline', message: 'No storage areas yet. They are added on the website.' }}
      renderItem={({ code, name, isActive }) => (
        <Card style={styles.card}>
          <Words tone="strong">{name || code}</Words>
          <Words tone="muted">{code}</Words>
          {isActive ? null : <Statuses statuses={[shopStatus(false)]} />}
        </Card>
      )}
    />
  );
}

const WAYS = ['out', 'in'] as const;
/** The server filters by one end of a transfer at a time, so what leaves and what comes are two lists. */
function Transfers({ shopId }: { shopId: string }) {
  const { asked, change } = useListAddress({ way: WAYS }, ['way']);
  const way = asked.way ?? 'out';
  const list = useStockTransferList(way === 'out' ? { fromShopId: shopId } : { toShopId: shopId });
  return (
    <ListPage list={list} about="the transfers" part={way} empty={{ icon: 'swap-horizontal-outline', message: way === 'out' ? 'Nothing was sent from this shop.' : 'Nothing was sent to this shop.' }} renderItem={(transfer) => <TransferCard transfer={transfer} />}>
      <FilterChips options={[{ value: 'out', label: 'Going out' }, { value: 'in', label: 'Coming in' }]} value={way} onChange={(next) => change({ way: next })} />
    </ListPage>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  number: { marginBottom: spacing.sm },
  card: { marginBottom: 0, gap: spacing.xs },
});

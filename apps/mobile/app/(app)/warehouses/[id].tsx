import { StyleSheet } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ListPage } from '@/components/kit/ListPage';
import { OpenCard } from '@/components/kit/OpenCard';
import { Statuses, Words } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { TransferCard } from '@/components/TransferCard';
import { Card, Muted, Screen, Title } from '@/components/ui';
import { useListAddress } from '@/hooks/use-list-address';
import { useShops } from '@/hooks/use-shops';
import { useStockLedger, type StockMovement } from '@/hooks/use-stock-ledger';
import { useStockTransferList } from '@/hooks/use-stock-transfers';
import { useStorageLocations, type StorageLocation } from '@/hooks/use-storage-locations';
import { useWarehouseInventory, type WarehouseStockRow } from '@/hooks/use-warehouse';
import { useWholeList } from '@/hooks/use-whole-list';
import { formatDate, humanizeCode } from '@/lib/format';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { foundIn, isLow, shopStatus, stockText } from '@/lib/warehouses';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const TABS = ['stock', 'places', 'transfers', 'movements'] as const;
type Tab = (typeof TABS)[number];
const LABELS: Record<Tab, string> = { stock: 'Stock', places: 'Storage locations', transfers: 'Transfers', movements: 'Movements' };
/** The latest movements: the whole of them is a report. */
const MOST_MOVEMENTS = 50;

/** One warehouse: what it holds, where things are put, and what moves. */
export default function WarehouseScreen() {
  const { id = '' } = useLocalSearchParams<{ id: string }>();
  const user = useAuthStore((s) => s.user);
  const shop = useShops().data?.find((one) => one.id === id);
  const { asked, change } = useListAddress({ tab: TABS }, ['tab']);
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
        <Title>{shop?.shopName ?? 'Warehouse'}</Title>
        {shop ? <Muted style={styles.number}>{[`#${shop.shopNumber}`, shop.isActive ? null : shopStatus(false).label].filter(Boolean).join(' · ')}</Muted> : null}
        {tabs.length > 1 ? <FilterChips options={tabs.map((tab) => ({ value: tab, label: LABELS[tab] }))} value={open ?? ''} onChange={(tab) => change({ tab })} keepsChosenInView /> : null}
        {open === 'stock' ? <Stock shopId={id} /> : open === 'places' ? <Places shopId={id} /> : open === 'transfers' ? <Transfers shopId={id} /> : open === 'movements' ? <Movements shopId={id} /> : null}
      </Screen>
    </PermissionGate>
  );
}

const productOf = ({ productId }: WarehouseStockRow) => productId;
function Stock({ shopId }: { shopId: string }) {
  const query = useWarehouseInventory(shopId);
  const { asked, change, isFiltered, showAll } = useListAddress({ search: 'search' });
  const rows = query.data ?? [];
  const list = useWholeList(query, foundIn(rows, asked.search), productOf);
  return (
    <ListPage
      list={list}
      about="the stock"
      part={asked.search ?? ''}
      search={{ value: asked.search, placeholder: 'Search by name or code', onSearch: (search) => change({ search }) }}
      shown={query.data ? stockText(rows) : undefined}
      isFiltered={isFiltered}
      onShowAll={showAll}
      empty={{ icon: 'cube-outline', message: 'No products are kept at this warehouse.' }}
      renderItem={(row) => (
        <OpenCard title={row.description || row.productCode} about={row.productCode} statuses={[{ label: String(row.currentStock), tone: isLow(row) ? 'warning' : 'success' }]} hint="Opens the product" onPress={() => router.push(`/products/${row.productId}` as Href)} />
      )}
    />
  );
}

const placeOf = ({ id }: StorageLocation) => id;
function Places({ shopId }: { shopId: string }) {
  const query = useStorageLocations(shopId);
  const list = useWholeList(query, query.data ?? [], placeOf);
  return (
    <ListPage
      list={list}
      about="the storage locations"
      part=""
      empty={{ icon: 'grid-outline', message: 'No storage locations yet. They are added on the website.' }}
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
    <ListPage list={list} about="the transfers" part={way} empty={{ icon: 'swap-horizontal-outline', message: way === 'out' ? 'Nothing was sent from this warehouse.' : 'Nothing was sent to this warehouse.' }} renderItem={(transfer) => <TransferCard transfer={transfer} />}>
      <FilterChips options={[{ value: 'out', label: 'Going out' }, { value: 'in', label: 'Coming in' }]} value={way} onChange={(next) => change({ way: next })} />
    </ListPage>
  );
}

const movementOf = ({ id }: StockMovement) => id;
function Movements({ shopId }: { shopId: string }) {
  const query = useStockLedger({ shopId });
  const list = useWholeList(query, (query.data ?? []).slice(-MOST_MOVEMENTS).reverse(), movementOf);
  return (
    <ListPage
      list={list}
      about="the movements"
      part=""
      empty={{ icon: 'trending-up-outline', message: 'No movements in the report window.' }}
      renderItem={({ transactionDate, transactionType, referenceNumber, productCode, description, inQty, outQty, balanceQty }) => (
        <Card style={styles.card}>
          <Words tone="strong">{description || productCode}</Words>
          <Words tone="muted">{[formatDate(transactionDate), humanizeCode(transactionType), referenceNumber].filter(Boolean).join(' · ')}</Words>
          <Statuses statuses={[{ label: inQty > 0 ? `+${inQty}` : `-${outQty}`, tone: inQty > 0 ? 'success' : 'danger' }, { label: `Balance ${balanceQty}`, tone: 'default' }]} />
        </Card>
      )}
    />
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  number: { marginBottom: spacing.sm },
  card: { marginBottom: 0, gap: spacing.xs },
});

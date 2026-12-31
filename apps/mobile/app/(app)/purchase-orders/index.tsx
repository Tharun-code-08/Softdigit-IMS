import { useMemo, useState } from 'react';
import { StyleSheet } from 'react-native';
import { Link, router, Stack, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { SearchBar } from '@/components/SearchBar';
import { StatusBadge } from '@/components/StatusBadge';
import { usePurchaseOrderList, type POFilters, type PurchaseOrder } from '@/hooks/use-purchase-orders';
import { savedOrderTotals } from '@/lib/po-form';
import { parsePoRemarks } from '@/lib/po-document';
import { PagedList } from '@/components/PagedList';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { Button, ListRow, Screen, IconCircle } from '@/components/ui';
import { hasPermission } from '@/lib/permissions';
import { formatDate, formatMoney } from '@/lib/format';
import { spacing } from '@/theme';
import { FilterChips } from '@/components/FilterChips';

const STATUS_TABS = ['ALL', 'DRAFT', 'CONFIRMED', 'CANCELLED'] as const;

/** The same amount the order's own page shows, GST included. */
const grossTotal = (po: PurchaseOrder) => savedOrderTotals(po.items, parsePoRemarks(po.remarks).document, po.totalValue).grossTotal;

export default function PurchaseOrdersScreen() {
  const user = useAuthStore((s) => s.user);
  const canCreate = hasPermission(user, 'purchase_order:create');
  const shopId = defaultShopId(user);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filters: POFilters = useMemo(
    () => ({
      search: search.trim() || undefined,
      shopId: shopId || undefined,
      status: statusFilter === 'ALL' ? undefined : statusFilter,
      limit: 25,
    }),
    [search, shopId, statusFilter],
  );
  const list = usePurchaseOrderList(filters);

  return (
    <PermissionGate permission="purchase_order:read">
      {/* Mobile 3.3: a new purchase order. */}
      <Stack.Screen
        options={{ headerRight: canCreate ? () => <Button label="New PO" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/purchase-orders/new' as Href)} /> : undefined }}
      />
      <Screen style={styles.screen}>
        <SearchBar placeholder="Search PO number or supplier…" onSearch={setSearch} />
        <FilterChips options={[...STATUS_TABS]} value={statusFilter} onChange={(v) => setStatusFilter(v as typeof statusFilter)} />
        <PagedList
          list={list}
          failedMessage="Could not load purchase orders."
          empty={{ message: 'No purchase orders found.', icon: 'document-text-outline' }}
          renderItem={(item) => (
            <Link href={`/purchase-orders/${item.id}`} asChild>
              <ListRow
                left={<IconCircle name="document-text-outline" tone="default" size={40} />}
                title={`${item.poNumber} · ${item.oneTimeSupplierName ? `${item.oneTimeSupplierName} (one-time)` : item.supplier}`}
                subtitle={`${formatDate(item.poDate)} · ${formatMoney(grossTotal(item), item.currency)}`}
                right={<StatusBadge status={item.status} />}
              />
            </Link>
          )}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' },
});

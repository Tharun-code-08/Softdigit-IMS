import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, Stack, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { SearchBar } from '@/components/SearchBar';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { usePurchaseOrdersInfinite, type POFilters } from '@/hooks/use-purchase-orders';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { Button, EmptyState, ListRow, Screen, IconCircle } from '@/components/ui';
import { hasPermission } from '@/lib/permissions';
import { formatDate, formatMoney } from '@/lib/format';
import { spacing } from '@/theme';
import { FilterChips } from '@/components/FilterChips';

const STATUS_TABS = ['ALL', 'DRAFT', 'CONFIRMED', 'CANCELLED'] as const;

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
  const query = usePurchaseOrdersInfinite(filters);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="purchase_order:read">
      {/* Mobile 3.3: a new purchase order. */}
      <Stack.Screen
        options={{ headerRight: canCreate ? () => <Button label="New PO" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/purchase-orders/new' as Href)} /> : undefined }}
      />
      <Screen style={styles.screen}>
        <SearchBar placeholder="Search PO number or supplier…" onSearch={setSearch} />
        <FilterChips options={[...STATUS_TABS]} value={statusFilter} onChange={(v) => setStatusFilter(v as typeof statusFilter)} />
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load purchase orders." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={items}
            // Load the next page as the user scrolls.
            onEndReached={() => {
              if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
            }}
            onEndReachedThreshold={0.5}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState message="No purchase orders found." icon="document-text-outline" />}
            renderItem={({ item }) => (
              <Link href={`/purchase-orders/${item.id}`} asChild>
                <ListRow
                  left={<IconCircle name="document-text-outline" tone="default" size={40} />}
                  title={`${item.poNumber} · ${item.oneTimeSupplierName ? `${item.oneTimeSupplierName} (one-time)` : item.supplier}`}
                  subtitle={`${formatDate(item.poDate)} · ${formatMoney(item.totalValue, item.currency)}`}
                  right={<StatusBadge status={item.status} />}
                />
              </Link>
            )}
          />
        )}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' },
});

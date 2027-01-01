import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, Stack, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { SearchBar } from '@/components/SearchBar';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { StatusBadge } from '@/components/StatusBadge';
import { useSalesOrdersInfinite, type SOFilters, type SalesOrderStatus } from '@/hooks/use-sales-orders';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId } from '@/lib/shop-scope';
import { Button, EmptyState, ListRow, Screen, IconCircle } from '@/components/ui';
import { hasPermission } from '@/lib/permissions';
import { formatCurrency, formatDate } from '@/lib/format';
import { spacing } from '@/theme';
import { FilterChips } from '@/components/FilterChips';

const STATUS_TABS = ['ALL', 'DRAFT', 'CONFIRMED', 'FULFILLED', 'CANCELLED'] as const;

export default function SalesOrdersScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const [search, setSearch] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');

  const filters: SOFilters = useMemo(
    () => ({
      shopId: shopId || undefined,
      status: statusFilter === 'ALL' ? undefined : (statusFilter as SalesOrderStatus),
      take: 30,
    }),
    [shopId, statusFilter],
  );
  const query = useSalesOrdersInfinite(filters);
  const readOnly = useReadOnlyPlan();
  const canCreate = !readOnly && hasPermission(user, 'shop:write');

  const items = useMemo(() => {
    const rows = query.data?.pages.flatMap((p) => p.items) ?? [];
    const term = search.trim().toLowerCase();
    if (!term) return rows;
    return rows.filter(
      (o) =>
        o.soNumber.toLowerCase().includes(term) ||
        (o.customer?.customerName ?? '').toLowerCase().includes(term),
    );
  }, [query.data, search]);

  return (
    <PermissionGate permission="shop:read">
      {/* Mobile 3.2: a labelled header button, as on the other lists. */}
      <Stack.Screen
        options={{
          headerRight: canCreate ? () => <Button label="New order" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/sales-orders/new' as Href)} /> : undefined,
        }}
      />
      <Screen style={styles.screen}>
        <SearchBar placeholder="Search SO number or customer…" onSearch={setSearch} />
        <FilterChips options={[...STATUS_TABS]} value={statusFilter} onChange={(v) => setStatusFilter(v as typeof statusFilter)} />
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load sales orders." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            refreshControl={
              <RefreshControl
                refreshing={query.isRefetching && !query.isFetchingNextPage}
                onRefresh={() => void query.refetch()}
              />
            }
            onEndReached={() => {
              if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
            }}
            onEndReachedThreshold={0.5}
            ListFooterComponent={<ListFooterLoader loading={query.isFetchingNextPage} />}
            ListEmptyComponent={<EmptyState message="No sales orders found." icon="cart-outline" />}
            renderItem={({ item }) => (
              <Link href={`/sales-orders/${item.id}`} asChild>
                <ListRow
                  left={<IconCircle name="cart-outline" tone="default" size={40} />}
                  title={`${item.soNumber} · ${item.customer?.customerName ?? 'Customer'}`}
                  subtitle={`${formatDate(item.orderDate)} · ${formatCurrency(item.totalValue)}`}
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

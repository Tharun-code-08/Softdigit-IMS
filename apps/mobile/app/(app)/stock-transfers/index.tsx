import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Link, router, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { StatusBadge } from '@/components/StatusBadge';
import { FAB } from '@/components/FAB';
import { EmptyState, ListRow, Screen, IconCircle } from '@/components/ui';
import { useStockTransfersInfinite } from '@/hooks/use-stock-movements';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { formatDate } from '@/lib/format';
import { spacing } from '@/theme';

const STATUS_TABS = ['ALL', 'DRAFT', 'POSTED'] as const;

export default function StockTransfersScreen() {
  const user = useAuthStore((s) => s.user);
  const canCreate = hasPermission(user, 'stock_transfer:create');
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]>('ALL');
  const query = useStockTransfersInfinite({ status: statusFilter === 'ALL' ? undefined : statusFilter });
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="stock_transfer:read">
      <Screen style={styles.screen}>
        <View style={styles.tabs}>
          {STATUS_TABS.map((tab) => (
            <StatusBadge
              key={tab}
              status={tab === 'ALL' ? 'default' : tab}
              label={tab}
              onPress={() => setStatusFilter(tab)}
              active={statusFilter === tab}
            />
          ))}
        </View>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load stock transfers." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            // Room for the floating button, so it never covers the last row.
            contentContainerStyle={{ paddingBottom: 96 }}
            data={items}
            keyExtractor={(item) => item.id}
            refreshControl={
              <RefreshControl
                refreshing={query.isRefetching && !query.isFetchingNextPage}
                onRefresh={() => query.refetch()}
              />
            }
            onEndReached={() => {
              if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
            }}
            onEndReachedThreshold={0.5}
            ListFooterComponent={<ListFooterLoader loading={query.isFetchingNextPage} />}
            ListEmptyComponent={<EmptyState icon="swap-horizontal-outline" message="No stock transfers found." />}
            renderItem={({ item }) => (
              <Link href={`/stock-transfers/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="swap-horizontal-outline" tone="primary" size={40} />}
                  title={item.transferNumber}
                  subtitle={[
                    `${item.fromShop?.shopName ?? '?'} → ${item.toShop?.shopName ?? '?'}`,
                    formatDate(item.transferDate),
                    item.itemCount != null ? `${item.itemCount} item${item.itemCount === 1 ? '' : 's'}` : null,
                  ]
                    .filter(Boolean)
                    .join(' · ')}
                  right={<StatusBadge status={item.status} />}
                />
              </Link>
            )}
          />
        )}
        {canCreate ? (
          <FAB label="New stock transfer" onPress={() => router.push('/stock-transfers/new' as Href)} />
        ) : null}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' },
});

import { useMemo } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, type Href, Stack } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, ListRow, Screen, IconCircle, Button } from '@/components/ui';
import { useDamagedStockInfinite } from '@/hooks/use-stock-movements';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId } from '@/lib/shop-scope';
import { formatDate } from '@/lib/format';

export default function DamagedStockScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const canCreate = hasPermission(user, 'damage:create');
  const query = useDamagedStockInfinite({ shopId: shopId || undefined });
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="damage:read">
      {/* A labelled header button instead of a floating "+". */}
      <Stack.Screen
        options={{
          headerRight: canCreate
            ? () => <Button label="Report" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/damaged-stock/new' as Href)} />
            : undefined,
        }}
      />
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load damage reports." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            // Room for the floating button, so it never covers the last row.
            contentContainerStyle={{ paddingBottom: 96 }}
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
            ListEmptyComponent={<EmptyState icon="warning-outline" message="No damaged stock reported." />}
            renderItem={({ item }) => (
              <Link href={`/damaged-stock/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="warning-outline" tone="default" size={40} />}
                  title={`${item.damageNumber} · ${item.product?.productCode ?? 'Product'}`}
                  subtitle={[
                    `${item.damagedQuantity} ${item.product?.uom ?? ''}`.trim(),
                    item.reason,
                    formatDate(item.damageDate),
                  ]
                    .filter(Boolean)
                    .join(' · ')}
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
});

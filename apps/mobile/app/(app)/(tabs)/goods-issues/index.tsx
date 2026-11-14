import { useMemo } from 'react';
import { FlatList, Pressable, RefreshControl, StyleSheet } from 'react-native';
import { Link, router } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { useGoodsIssuesInfinite } from '@/hooks/use-goods-issues';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId } from '@/lib/shop-scope';
import { Badge, EmptyState, ListRow, Screen, colors, IconCircle } from '@/components/ui';

export default function GoodsIssuesScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const filters = useMemo(() => ({ shopId: shopId || undefined }), [shopId]);
  const query = useGoodsIssuesInfinite(filters);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const canCreate = hasPermission(user, 'goods_issue:create');

  return (
    <PermissionGate permission="goods_issue:read">
      <Screen style={{ paddingBottom: 0 }}>
        <FlatList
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
          ListEmptyComponent={
            query.isLoading ? (
              <ListSkeleton />
            ) : query.isError ? (
              <ErrorState message="Could not load goods issues." onRetry={() => query.refetch()} />
            ) : (
              <EmptyState message="No goods issues." />
            )
          }
          renderItem={({ item }) => (
            <Link href={`/goods-issues/${item.id}`} asChild>
              <ListRow
                left={<IconCircle name="exit-outline" tone="warning" size={40} />}
                title={item.giNumber}
                subtitle={`${item.shop?.shopName ?? ''} · ${item.issueReason}`}
                right={
                  <Badge
                    label={item.status}
                    tone={item.status === 'POSTED' ? 'success' : 'warning'}
                  />
                }
              />
            </Link>
          )}
        />
        {canCreate ? (
          <Pressable
            style={styles.fab}
            onPress={() => router.push('/goods-issues/new')}
            accessibilityRole="button"
            accessibilityLabel="New goods issue"
          >
            <Ionicons name="add" size={28} color="#fff" />
          </Pressable>
        ) : null}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  fab: {
    position: 'absolute',
    right: 20,
    bottom: 24,
    width: 56,
    height: 56,
    borderRadius: 28,
    backgroundColor: colors.primary,
    alignItems: 'center',
    justifyContent: 'center',
    elevation: 4,
  },
});

import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { Link, router, Stack } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { useGoodsIssuesInfinite, type GoodsIssueStatus } from '@/hooks/use-goods-issues';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { FilterChips } from '@/components/FilterChips';
import { StatusBadge } from '@/components/StatusBadge';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { defaultShopId } from '@/lib/shop-scope';
import { formatDate } from '@/lib/format';
import { Button, EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { colors, spacing, typography } from '@/theme';

const STATUSES = ['ALL', 'DRAFT', 'POSTED'];

export default function GoodsIssuesScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const [status, setStatus] = useState('ALL');
  const filters = useMemo(
    () => ({ shopId: shopId || undefined, status: status === 'ALL' ? undefined : (status as GoodsIssueStatus) }),
    [shopId, status],
  );
  const query = useGoodsIssuesInfinite(filters);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const canCreate = hasPermission(user, 'goods_issue:create');

  return (
    <PermissionGate permission="goods_issue:read">
      {/* An explicit "+ New issue" instead of a floating button. */}
      <Stack.Screen
        options={{
          headerRight: canCreate
            ? () => <Button label="New issue" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/goods-issues/new')} />
            : undefined,
        }}
      />
      <Screen style={styles.screen}>
        <FlatList
          data={items}
          keyExtractor={(item) => item.id}
          contentContainerStyle={styles.content}
          ListHeaderComponent={<FilterChips options={STATUSES} value={status} onChange={setStatus} />}
          refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} />}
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
              <EmptyState
                icon="exit-outline"
                title={status === 'ALL' ? 'No goods issues yet' : `No ${status.toLowerCase()} issues`}
                message="Issue stock to a sales order, production or maintenance."
                actionLabel={canCreate ? 'New issue' : undefined}
                onAction={canCreate ? () => router.push('/goods-issues/new') : undefined}
              />
            )
          }
          renderItem={({ item }) => {
            const count = (item as { itemCount?: number }).itemCount;
            return (
              <Link href={`/goods-issues/${item.id}`} asChild>
                <ListRow
                  left={<IconCircle name="exit-outline" tone="default" size={40} />}
                  title={item.giNumber}
                  subtitle={[item.shop?.shopName, item.issueReason].filter(Boolean).join(' · ')}
                  right={
                    <View style={styles.right}>
                      <StatusBadge status={item.status} />
                      <Text style={styles.meta}>
                        {[formatDate(item.giDate), count != null ? `${count} item${count === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}
                      </Text>
                    </View>
                  }
                />
              </Link>
            );
          }}
        />
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, paddingBottom: spacing['2xl'] },
  right: { alignItems: 'flex-end', gap: 4 },
  meta: { fontSize: typography.size.xs, color: colors.muted },
});

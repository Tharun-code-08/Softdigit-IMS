import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, type Href, Stack } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, ListRow, Screen, IconCircle, Button } from '@/components/ui';
import { useStocktakes } from '@/hooks/use-stock-count';
import { countProgress, countTitle, isCountable, statusLabel, type Stocktake } from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { hasAnyPermission } from '@/lib/permissions';
import { formatDate } from '@/lib/format';

/** Counting (including a recount) happens on the count screen; everything after submit is on the review screen. */
function target(stocktake: Stocktake): Href {
  return (
    isCountable(stocktake.status) ? `/stock-count/${stocktake.id}` : `/stock-count/${stocktake.id}/review`
  ) as Href;
}

export default function StockCountListScreen() {
  const user = useAuthStore((s) => s.user);
  const query = useStocktakes();
  // Starting a count means choosing an approver; the server lists the people who may approve for this shop.
  const canStart = hasAnyPermission(user, 'shop:write', 'stock_count:write');

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      {/* A labelled header button instead of a floating "+". */}
      <Stack.Screen
        options={{
          headerRight: canStart
            ? () => <Button label="New count" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/stock-count/new' as Href)} />
            : undefined,
        }}
      />
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load stock counts." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            // Room for the floating button, so it never covers the last row.
            contentContainerStyle={{ paddingBottom: 96 }}
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={
              <EmptyState
                icon="clipboard-outline"
                message={
                  canStart
                    ? 'No stock counts yet. Start one with New count.'
                    : 'No stock counts yet. Counts are started from the web app.'
                }
              />
            }
            renderItem={({ item }) => {
              const progress = countProgress(item);
              const mine = item.approvalAssigneeId === user?.id && item.status === 'PENDING_APPROVAL';
              return (
                <Link href={target(item)} asChild>
                  <ListRow
                    left={<IconCircle name="clipboard-outline" tone="default" size={40} />}
                    title={`${item.sessionNumber} · ${countTitle(item)}`}
                    subtitle={[
                      formatDate(item.createdAt),
                      isCountable(item.status) ? `${progress.counted}/${progress.total} counted` : `${progress.total} item${progress.total === 1 ? '' : 's'}`,
                      mine ? 'waiting for your approval' : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    right={<StatusBadge status={item.status} label={statusLabel(item.status)} />}
                  />
                </Link>
              );
            }}
          />
        )}
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
});

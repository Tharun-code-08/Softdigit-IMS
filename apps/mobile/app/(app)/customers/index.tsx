import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { SearchBar } from '@/components/SearchBar';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { Badge, EmptyState, ListRow, Screen } from '@/components/ui';
import { useCustomersInfinite } from '@/hooks/use-master-data';
import { colors } from '@/theme';

export default function CustomersScreen() {
  const [search, setSearch] = useState('');
  const query = useCustomersInfinite(search);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <SearchBar placeholder="Search customer name or code…" onSearch={setSearch} />
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load customers." onRetry={() => query.refetch()} />
        ) : (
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
              <EmptyState
                icon="people-outline"
                message={search.trim() ? 'No customers match your search.' : 'No customers yet.'}
              />
            }
            renderItem={({ item }) => (
              <Link href={`/customers/${item.id}` as Href} asChild>
                <ListRow
                  title={item.customerName}
                  subtitle={[item.customerCode, item.phone, item.city].filter(Boolean).join(' · ')}
                  left={<Ionicons name="person-outline" size={26} color={colors.primary} />}
                  right={item.isActive ? undefined : <Badge label="INACTIVE" tone="danger" />}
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

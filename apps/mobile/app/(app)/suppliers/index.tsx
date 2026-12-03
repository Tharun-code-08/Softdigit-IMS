import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, router, Stack, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { SearchBar } from '@/components/SearchBar';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { Badge, Button, EmptyState, ListRow, Screen } from '@/components/ui';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { useSuppliersInfinite } from '@/hooks/use-master-data';
import { colors } from '@/theme';

export default function SuppliersScreen() {
  const canCreate = hasPermission(useAuthStore((st) => st.user), 'supplier:write');
  const [search, setSearch] = useState('');
  const query = useSuppliersInfinite(search);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="supplier:read">
      {/* Mobile 3.3: add a supplier. */}
      <Stack.Screen
        options={{ headerRight: canCreate ? () => <Button label="New supplier" icon="add" size="sm" fullWidth={false} onPress={() => router.push('/suppliers/edit' as Href)} /> : undefined }}
      />
      <Screen style={styles.screen}>
        <SearchBar placeholder="Search supplier name or code…" onSearch={setSearch} />
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load suppliers." onRetry={() => query.refetch()} />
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
            ListEmptyComponent={
              <EmptyState
                icon="business-outline"
                message={search.trim() ? 'No suppliers match your search.' : 'No suppliers yet.'}
              />
            }
            renderItem={({ item }) => (
              <Link href={`/suppliers/${item.id}` as Href} asChild>
                <ListRow
                  title={item.supplierName}
                  subtitle={[item.supplierCode, item.contactPerson, item.city].filter(Boolean).join(' · ')}
                  left={<Ionicons name="business-outline" size={26} color={colors.primary} />}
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

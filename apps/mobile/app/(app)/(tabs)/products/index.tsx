import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { useProductsInfinite } from '@/hooks/use-products';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { useAuthStore } from '@/store/authStore';
import { defaultShopId, isShopOnlyUser } from '@/lib/shop-scope';
import { getApiErrorMessage } from '@/lib/api-error';
import { useDebounce } from '@/hooks/use-debounce';
import { ProductImage } from '@/components/ProductImage';
import { EmptyState, Input, ListRow, Muted, Screen, Title } from '@/components/ui';

export default function ProductsScreen() {
  const user = useAuthStore((s) => s.user);
  const shopId = defaultShopId(user);
  const [search, setSearch] = useState('');
  const debouncedSearch = useDebounce(search, 350);
  const filters = useMemo(
    () => ({
      search: debouncedSearch.trim() || undefined,
      shopId: shopId || undefined,
      isActive: true,
      limit: 30,
    }),
    [debouncedSearch, shopId],
  );
  const query = useProductsInfinite(filters);
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);
  const total = query.data?.pages[0]?.meta.total;

  const listHeader = (
    <>
      <Title>Products</Title>
      {isShopOnlyUser(user) && user?.shop?.shopName ? (
        <Input editable={false} value={user.shop.shopName} />
      ) : null}
      <Input
        placeholder="Search code or description"
        value={search}
        onChangeText={setSearch}
      />
      {total != null && items.length > 0 ? (
        <Muted style={styles.count}>{`Showing ${items.length} of ${total}`}</Muted>
      ) : null}
    </>
  );

  return (
    <PermissionGate permission="product:read">
      <Screen style={styles.screen}>
        <FlatList
          style={styles.list}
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
          ListHeaderComponent={listHeader}
          ListEmptyComponent={
            query.isLoading ? (
              <ListSkeleton />
            ) : query.isError ? (
              <ErrorState
                message={getApiErrorMessage(query.error, 'Could not load products.')}
                onRetry={() => query.refetch()}
              />
            ) : (
              <EmptyState message="No products found." />
            )
          }
          renderItem={({ item }) => (
            <Link href={`/products/${item.id}`} asChild>
              <ListRow
                title={item.productCode}
                subtitle={`${item.description} · ${item.uom} · stock ${item.currentStock ?? item.totalStock ?? 0}`}
                left={<ProductImage uri={item.thumbnailUrl} category={item.category} />}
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
  list: { flex: 1 },
  count: { marginBottom: 8 },
});

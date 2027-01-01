import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { useShops } from '@/hooks/use-shops';
import { Badge, EmptyState, ListRow, Screen } from '@/components/ui';
import { colors } from '@/theme';

export default function WarehousesScreen() {
  const query = useShops();
  const shops = query.data ?? [];

  return (
    <PermissionGate permission={['shop:read', 'store:read']}>
      <Screen style={styles.screen}>
        <FlatList
          data={shops}
          keyExtractor={(item) => item.id}
          refreshControl={
            <RefreshControl refreshing={query.isFetching} onRefresh={() => void query.refetch()} />
          }
          ListEmptyComponent={
            query.isLoading ? (
              <ListSkeleton />
            ) : query.isError ? (
              <ErrorState message="Could not load warehouses." onRetry={() => query.refetch()} />
            ) : (
              <EmptyState icon="business-outline" message="No warehouses found." />
            )
          }
          renderItem={({ item }) => (
            <Link href={`/warehouses/${item.id}` as Href} asChild>
              <ListRow
                title={item.shopName}
                subtitle={`#${item.shopNumber}`}
                left={<Ionicons name="business-outline" size={28} color={colors.primary} />}
                right={
                  item.isActive ? (
                    <Badge label="ACTIVE" tone="success" />
                  ) : (
                    <Badge label="INACTIVE" tone="danger" />
                  )
                }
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
});

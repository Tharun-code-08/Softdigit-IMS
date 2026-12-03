import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, type Href } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useSupplierReturns } from '@/hooks/use-supplier-returns';
import { formatDate, formatMoney } from '@/lib/format';

/** Procurement › Supplier returns (mobile 3.4, V3). A return is made from a posted goods receipt. */
export default function SupplierReturnsScreen() {
  const query = useSupplierReturns();
  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load supplier returns." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="arrow-undo-outline" message="No supplier returns. Return goods from a posted goods receipt." />}
            renderItem={({ item }) => (
              <Link href={`/supplier-returns/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="arrow-undo-outline" tone="default" size={40} />}
                  title={`${item.returnNumber} · ${item.supplier?.supplierName ?? 'Supplier'}`}
                  subtitle={[formatDate(item.returnDate), formatMoney(Number(item.totalValue)), item.goodsReceipt?.grNumber].filter(Boolean).join(' · ')}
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

const styles = StyleSheet.create({ screen: { padding: 0 } });

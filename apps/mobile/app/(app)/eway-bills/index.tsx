import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, type Href } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useEwayBills } from '@/hooks/use-eway-bills';
import { formatDate, formatMoney } from '@/lib/format';

/** E-way bills (mobile 3.4, V4). One is made from an invoice or a posted delivery note. */
export default function EwayBillsScreen() {
  const query = useEwayBills();
  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load e-way bills." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="car-outline" message="No e-way bills. Make one from an invoice or a delivery." />}
            renderItem={({ item }) => (
              <Link href={`/eway-bills/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="car-outline" tone="default" size={40} />}
                  title={`${item.status === 'DRAFT' ? 'Draft' : item.ewayBillNumber} · ${item.toName}`}
                  subtitle={[item.documentNumber, formatDate(item.documentDate), formatMoney(Number(item.totalValue)), item.vehicleNumber].filter(Boolean).join(' · ')}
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

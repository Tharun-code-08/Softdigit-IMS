import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useCreditNotes } from '@/hooks/use-credit-notes';
import { formatDate, formatMoney } from '@/lib/format';

/** Accounting › More › Credit notes (mobile 2.4, Q2): the latest, from returns and given on their own. */
export default function CreditNotesScreen() {
  const query = useCreditNotes();
  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load credit notes." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="return-down-back-outline" message="No credit notes yet. Give credit from an invoice’s page." />}
            renderItem={({ item }) => (
              <Link href={`/credit-notes/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="return-down-back-outline" tone="default" size={40} />}
                  title={`${item.creditNumber} · ${formatMoney(item.amount)}`}
                  subtitle={[item.customer?.customerName, formatDate(item.creditDate), item.invoice ? `on ${item.invoice.invoiceNumber}` : item.return ? `return ${item.return.returnNumber}` : null].filter(Boolean).join(' · ')}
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

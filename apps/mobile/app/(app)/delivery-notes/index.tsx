import { useState } from 'react';
import { FlatList, RefreshControl, StyleSheet } from 'react-native';
import { Link, type Href } from 'expo-router';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { ListSkeleton } from '@/components/ListSkeleton';
import { PermissionGate } from '@/components/PermissionGate';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, IconCircle, ListRow, Screen } from '@/components/ui';
import { useDeliveryNotes, type DeliveryNoteStatus } from '@/hooks/use-delivery-notes';
import { formatDate } from '@/lib/format';
import { spacing } from '@/theme';

const TABS = ['DRAFT', 'POSTED', 'ALL'] as const;
const LABELS: Record<(typeof TABS)[number], string> = { DRAFT: 'To pick', POSTED: 'Delivered', ALL: 'All' };

/** Sales › Deliveries (mobile 3.2, R3): notes to pick, and those delivered. A note is made from a confirmed order. */
export default function DeliveriesScreen() {
  const [tab, setTab] = useState<(typeof TABS)[number]>('DRAFT');
  const query = useDeliveryNotes(tab === 'ALL' ? undefined : (tab as DeliveryNoteStatus));
  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <FilterChips options={TABS.map((t) => ({ value: t, label: LABELS[t] }))} value={tab} onChange={(v) => setTab(v as typeof tab)} />
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load deliveries." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={query.data ?? []}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
            ListEmptyComponent={<EmptyState icon="cube-outline" message={tab === 'DRAFT' ? 'Nothing to pick. Deliver from a confirmed sales order.' : 'No delivery notes.'} />}
            renderItem={({ item }) => (
              <Link href={`/delivery-notes/${item.id}` as Href} asChild>
                <ListRow
                  left={<IconCircle name="cube-outline" tone="default" size={40} />}
                  title={`${item.dnNumber} · ${item.customer?.customerName ?? 'Customer'}`}
                  subtitle={[formatDate(item.dnDate), item.salesOrder?.soNumber, item._count ? `${item._count.items} line${item._count.items === 1 ? '' : 's'}` : null].filter(Boolean).join(' · ')}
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

const styles = StyleSheet.create({ screen: { padding: spacing.base, paddingBottom: 0 } });

import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Link, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { StatusBadge } from '@/components/StatusBadge';
import { EmptyState, ListRow, Screen, IconCircle } from '@/components/ui';
import { invoiceBalance, useInvoicesInfinite, type InvoiceStatus } from '@/hooks/use-master-data';
import { formatDate, formatMoney } from '@/lib/format';
import { spacing } from '@/theme';

const STATUS_TABS = ['ALL', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
const TAB_LABELS: Record<(typeof STATUS_TABS)[number], string> = {
  ALL: 'ALL',
  ISSUED: 'ISSUED',
  PARTIALLY_PAID: 'PART PAID',
  PAID: 'PAID',
  VOID: 'VOID',
};

export default function InvoicesScreen() {
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]>('ALL');
  const query = useInvoicesInfinite({
    status: statusFilter === 'ALL' ? undefined : (statusFilter as InvoiceStatus),
  });
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        <View style={styles.tabs}>
          {STATUS_TABS.map((tab) => (
            <StatusBadge
              key={tab}
              status={tab === 'ALL' ? 'default' : tab}
              label={TAB_LABELS[tab]}
              onPress={() => setStatusFilter(tab)}
              active={statusFilter === tab}
            />
          ))}
        </View>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load invoices." onRetry={() => query.refetch()} />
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
            ListEmptyComponent={<EmptyState icon="receipt-outline" message="No invoices found." />}
            renderItem={({ item }) => {
              const balance = invoiceBalance(item);
              return (
                <Link href={`/invoices/${item.id}` as Href} asChild>
                  <ListRow
                    left={<IconCircle name="receipt-outline" tone="primary" size={40} />}
                    title={`${item.invoiceNumber} · ${item.customer?.customerName ?? 'Customer'}`}
                    subtitle={[
                      formatDate(item.invoiceDate),
                      formatMoney(item.totalValue, item.currency),
                      balance > 0 && item.status !== 'VOID' ? `due ${formatMoney(balance, item.currency)}` : null,
                    ]
                      .filter(Boolean)
                      .join(' · ')}
                    right={<StatusBadge status={item.status} />}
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
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' },
});

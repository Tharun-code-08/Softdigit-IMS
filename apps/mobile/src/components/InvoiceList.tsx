import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Link, type Href } from 'expo-router';
import { PermissionGate } from './PermissionGate';
import { ListSkeleton } from './ListSkeleton';
import { ErrorState } from './ErrorState';
import { ListFooterLoader } from './ListFooterLoader';
import { StatusBadge } from './StatusBadge';
import { EmptyState, ListRow, Screen, IconCircle } from './ui';
import { invoiceBalance, useInvoicesInfinite, type InvoiceStatus } from '@/hooks/use-master-data';
import { formatDate, formatMoney } from '@/lib/format';
import { spacing } from '@/theme';
import { FilterChips } from './FilterChips';

const STATUS_TABS = ['ALL', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
const TAB_LABELS: Record<(typeof STATUS_TABS)[number], string> = {
  ALL: 'All',
  ISSUED: 'Issued',
  PARTIALLY_PAID: 'Part paid',
  PAID: 'Paid',
  VOID: 'Void',
};

/** The customer bills list (Accounting › Bills, and the /invoices route). */
/** `inTab`: drawn under a tab's own top bar, so no screen wrapper of its own. */
export function InvoiceList({ inTab = false }: { inTab?: boolean } = {}) {
  const Wrap = inTab ? View : Screen;
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]>('ALL');
  const query = useInvoicesInfinite({
    status: statusFilter === 'ALL' ? undefined : (statusFilter as InvoiceStatus),
  });
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="shop:read">
      <Wrap style={inTab ? styles.inTab : styles.screen}>
        <FilterChips options={STATUS_TABS.map((t) => ({ value: t, label: TAB_LABELS[t] }))} value={statusFilter} onChange={(v) => setStatusFilter(v as typeof statusFilter)} />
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
                onRefresh={() => void query.refetch()}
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
                    left={<IconCircle name="receipt-outline" tone="default" size={40} />}
                    title={`${item.invoiceNumber} · ${item.walkInName ?? item.customer?.customerName ?? 'Customer'}`}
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
      </Wrap>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  inTab: { flex: 1, padding: spacing.base, paddingBottom: 0 },
  tabs: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.md, flexWrap: 'wrap' },
});

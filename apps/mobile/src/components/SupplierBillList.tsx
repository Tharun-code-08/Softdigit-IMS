import { useMemo, useState } from 'react';
import { FlatList, RefreshControl, StyleSheet, View } from 'react-native';
import { Link, type Href } from 'expo-router';
import { PermissionGate } from './PermissionGate';
import { ListSkeleton } from './ListSkeleton';
import { ErrorState } from './ErrorState';
import { ListFooterLoader } from './ListFooterLoader';
import { StatusBadge } from './StatusBadge';
import { FilterChips } from './FilterChips';
import { EmptyState, IconCircle, ListRow } from './ui';
import { billToPay, useSupplierBillsInfinite, type SupplierBillStatus } from '@/hooks/use-supplier-bills';
import { formatDate, formatMoney } from '@/lib/format';
import { spacing } from '@/theme';

const STATUS_TABS = ['ALL', 'ISSUED', 'PARTIALLY_PAID', 'PAID', 'VOID'] as const;
const TAB_LABELS: Record<(typeof STATUS_TABS)[number], string> = { ALL: 'All', ISSUED: 'To pay', PARTIALLY_PAID: 'Part paid', PAID: 'Paid', VOID: 'Void' };

/** Supplier bills and what is still owed on each (Accounting › Bills › Supplier bills, mobile 2.4). */
export function SupplierBillList() {
  const [statusFilter, setStatusFilter] = useState<(typeof STATUS_TABS)[number]>('ALL');
  const query = useSupplierBillsInfinite({ status: statusFilter === 'ALL' ? undefined : (statusFilter as SupplierBillStatus) });
  const items = useMemo(() => query.data?.pages.flatMap((p) => p.items) ?? [], [query.data]);

  return (
    <PermissionGate permission="shop:read">
      <View style={styles.wrap}>
        <FilterChips options={STATUS_TABS.map((t) => ({ value: t, label: TAB_LABELS[t] }))} value={statusFilter} onChange={(v) => setStatusFilter(v as typeof statusFilter)} />
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load supplier bills." onRetry={() => query.refetch()} />
        ) : (
          <FlatList
            data={items}
            keyExtractor={(item) => item.id}
            refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} />}
            onEndReached={() => {
              if (query.hasNextPage && !query.isFetchingNextPage) void query.fetchNextPage();
            }}
            onEndReachedThreshold={0.5}
            ListFooterComponent={<ListFooterLoader loading={query.isFetchingNextPage} />}
            ListEmptyComponent={<EmptyState icon="document-text-outline" message="No supplier bills found." />}
            renderItem={({ item }) => {
              const toPay = billToPay(item);
              return (
                <Link href={`/supplier-bills/${item.id}` as Href} asChild>
                  <ListRow
                    left={<IconCircle name="document-text-outline" tone="default" size={40} />}
                    title={`${item.billNumber} · ${item.supplier?.supplierName ?? 'Supplier'}`}
                    subtitle={[formatDate(item.billDate), formatMoney(item.totalValue, item.currency), toPay > 0 && item.status !== 'VOID' ? `to pay ${formatMoney(toPay, item.currency)}` : null]
                      .filter(Boolean)
                      .join(' · ')}
                    right={<StatusBadge status={item.status} />}
                  />
                </Link>
              );
            }}
          />
        )}
      </View>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({ wrap: { flex: 1, padding: spacing.base, paddingBottom: 0 } });

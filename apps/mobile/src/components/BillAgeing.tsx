import { router, type Href } from 'expo-router';
import { useInfiniteQuery } from '@tanstack/react-query';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { api } from '@/api/client';
import { ErrorState } from '@/components/ErrorState';
import { ListFooterLoader } from '@/components/ListFooterLoader';
import { Card, EmptyState, ListRow, Muted, Screen } from '@/components/ui';
import { useMoney } from '@/hooks/use-party-money';
import { lateWords, toBillAgeingPage } from '@/lib/bill-ageing';
import { describeError } from '@/lib/errors';
import { unwrapData } from '@/lib/envelope';
import { colors, spacing, typography } from '@/theme';

const TEXT = {
  caption: 'Customers owe you',
  overdue: 'Overdue',
  customers: 'Customers',
  none: 'No customer owes you anything.',
  failed: 'Could not load what customers owe.',
  note: 'Worked out from unpaid bills.',
};

/** What customers owe, from their unpaid bills. `why` says what keeps the books' ageing back. */
export function BillAgeing({ why }: { why?: string }) {
  const money = useMoney();
  const query = useInfiniteQuery({
    queryKey: ['aging', 'bills'],
    initialPageParam: 1,
    queryFn: async ({ pageParam }) =>
      toBillAgeingPage(unwrapData((await api.get('/reports/customer-aging', { params: { sort_by: 'overdueAmount', page: pageParam, limit: 50 } })).data), pageParam),
    getNextPageParam: (last) => last.next ?? undefined,
  });
  const rows = query.data?.pages.flatMap((page) => page.rows) ?? [];
  const first = query.data?.pages[0];

  return (
    <Screen style={styles.screen}>
      <FlatList
        data={rows}
        keyExtractor={(row) => row.customerId}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={query.isRefetching && !query.isFetchingNextPage} onRefresh={() => void query.refetch()} />}
        onEndReachedThreshold={0.5}
        onEndReached={() => {
          if (query.hasNextPage && !query.isFetchingNextPage && !query.isFetchNextPageError) void query.fetchNextPage();
        }}
        ListHeaderComponent={
          <View style={styles.header}>
            <Muted>{why ? `${why}. ${TEXT.note}` : TEXT.note}</Muted>
            {first ? (
              <Card style={styles.card}>
                <Muted style={styles.caption}>{TEXT.caption}</Muted>
                <Text style={styles.big}>{money(first.outstanding)}</Text>
                <Row label={TEXT.overdue} value={money(first.overdue)} danger={first.overdue > 0} />
                <Row label={TEXT.customers} value={String(first.customers)} />
              </Card>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          query.isPending ? (
            <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
          ) : query.isError ? (
            <ErrorState message={`${TEXT.failed} ${describeError(query.error).message}`} onRetry={() => void query.refetch()} />
          ) : (
            <EmptyState icon="checkmark-circle-outline" message={TEXT.none} />
          )
        }
        ListFooterComponent={<ListFooterLoader loading={query.isFetchingNextPage} />}
        renderItem={({ item }) => (
          <ListRow
            title={item.customerName}
            subtitle={lateWords(item)}
            right={<Text style={[styles.amount, item.overdue > 0 && styles.danger]}>{money(item.outstanding)}</Text>}
            onPress={() => router.push(`/customers/${item.customerId}` as Href)}
          />
        )}
      />
    </Screen>
  );
}

function Row({ label, value, danger }: { label: string; value: string; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <Muted style={styles.rowLabel}>{label}</Muted>
      <Text style={[styles.rowValue, danger && styles.danger]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.sm, paddingBottom: spacing.xl },
  header: { gap: spacing.md },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  card: { gap: spacing.xs },
  caption: { fontSize: typography.size.sm, fontWeight: '600' },
  big: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, minHeight: 24, alignItems: 'center' },
  rowLabel: { fontSize: typography.size.sm },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  amount: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  danger: { color: colors.danger },
});

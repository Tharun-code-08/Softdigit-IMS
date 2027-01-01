import { useState } from 'react';
import { ActivityIndicator, FlatList, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { FilterChips } from '@/components/FilterChips';
import { ErrorState } from '@/components/ErrorState';
import { BillAgeing } from '@/components/BillAgeing';
import { BooksGate } from '@/components/BooksGate';
import { Card, EmptyState, ListRow, Muted, Screen } from '@/components/ui';
import { useBooks } from '@/hooks/use-books';
import { useAging } from '@/hooks/use-finance-reports';
import { useAccountingAccess, useMoney } from '@/hooks/use-party-money';
import { usesBillAgeing } from '@/lib/books-state';
import { agingPartyRoute, bucketLabel, isZero, type AgingSide } from '@/lib/report-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

/**
 * Ageing (mobile roadmap 2.2, N2): what customers owe or what you owe, by how late it is, from the
 * server's ageing report. Each party's row opens their page. While the books cannot give it (a
 * trial, books not set up), what customers owe is shown from their unpaid bills.
 */
export default function AgingScreen() {
  const { state } = useBooks();
  const canSeeReports = useAccountingAccess().statements;
  if (usesBillAgeing(state, canSeeReports)) return <BillAgeing why={'title' in state ? state.title : undefined} />;
  return (
    <BooksGate>
      <BooksAgeing />
    </BooksGate>
  );
}

function BooksAgeing() {
  const [side, setSide] = useState<AgingSide>('RECEIVABLE');
  const query = useAging(side);
  const money = useMoney();
  const report = query.data;

  return (
    <Screen style={styles.screen}>
      <FlatList
        data={report?.rows ?? []}
        keyExtractor={(row) => row.partyId}
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
        ListHeaderComponent={
          <View style={styles.header}>
            <FilterChips options={[{ value: 'RECEIVABLE', label: 'Customers' }, { value: 'PAYABLE', label: 'Suppliers' }]} value={side} onChange={(v) => setSide(v as AgingSide)} />
            {report ? (
              <Card style={styles.card}>
                <Muted style={styles.caption}>{side === 'RECEIVABLE' ? 'Customers owe you' : 'You owe suppliers'}</Muted>
                <Text style={styles.big}>{money(report.totals.net)}</Text>
                {report.asOf ? <Muted style={styles.small}>{`As of ${formatDate(report.asOf)}`}</Muted> : null}
                {report.columns.map((column, i) => (
                  <Row key={column} label={bucketLabel(column)} value={money(report.totals.buckets[i] ?? '0')} danger={i > 0 && column !== 'Not due' && !isZero(report.totals.buckets[i])} />
                ))}
                {!isZero(report.totals.unallocated) ? <Row label={side === 'RECEIVABLE' ? 'Payments not yet matched' : 'Payments not yet matched'} value={money(report.totals.unallocated)} /> : null}
              </Card>
            ) : null}
          </View>
        }
        ListEmptyComponent={
          query.isPending ? (
            <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
          ) : query.isError ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load the ageing.')} onRetry={() => query.refetch()} />
          ) : (
            <EmptyState icon="checkmark-circle-outline" message={side === 'RECEIVABLE' ? 'No customer owes you anything.' : 'You owe no supplier anything.'} />
          )
        }
        renderItem={({ item }) => {
          const route = agingPartyRoute(side, item.partyId);
          const late = report ? report.columns.map((c, i) => ({ c, v: item.buckets[i] })).filter(({ c, v }) => c !== 'Not due' && !isZero(v)) : [];
          const oldest = late.length ? late[late.length - 1] : null;
          return (
            <ListRow
              title={item.partyName}
              subtitle={oldest ? `Oldest: ${bucketLabel(oldest.c)}` : 'Not due yet'}
              right={<Text style={[styles.amount, oldest && styles.danger]}>{money(item.net)}</Text>}
              onPress={route ? () => router.push(route as Href) : undefined}
            />
          );
        }}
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
  small: { fontSize: typography.size.xs, marginBottom: spacing.xs },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, minHeight: 24, alignItems: 'center' },
  rowLabel: { fontSize: typography.size.sm },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  amount: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  danger: { color: colors.danger },
});

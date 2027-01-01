import { useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { AccountTree } from '@/components/AccountTree';
import { BooksGate } from '@/components/BooksGate';
import { ErrorState } from '@/components/ErrorState';
import { PeriodPicker } from '@/components/PeriodPicker';
import { Card, Muted, Screen, Subtitle } from '@/components/ui';
import { useProfitAndLoss } from '@/hooks/use-finance-reports';
import { useFiscalYearStart, useMoney } from '@/hooks/use-party-money';
import { buildTree, combine } from '@/lib/report-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import type { DateRange } from '@/lib/periods';
import { colors, spacing, typography } from '@/theme';

/**
 * Profit and loss (mobile roadmap 2.2, N2): income, expenses and the profit or loss for a period,
 * by account group, from the server's report. Groups open to their accounts.
 */
export default function ProfitAndLossScreen() {
  return (
    <BooksGate>
      <ProfitAndLoss />
    </BooksGate>
  );
}

function ProfitAndLoss() {
  const fyStart = useFiscalYearStart();
  const money = useMoney();
  const [range, setRange] = useState<DateRange | null>(null);
  const query = useProfitAndLoss(range);
  const pl = query.data;
  const profit = pl ? Number(combine(pl.netProfit)) : 0;

  return (
    <Screen style={styles.screen}>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
        <PeriodPicker kinds={['this-month', 'this-quarter', 'this-fy', 'custom']} initial="this-month" fyStartMonth={fyStart} onChange={(r) => setRange(r)} />
        {range ? <Muted>{`${formatDate(range.from)} – ${formatDate(range.to)}`}</Muted> : null}
        {query.isPending && range ? (
          <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
        ) : query.isError ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load profit and loss.')} onRetry={() => query.refetch()} />
        ) : pl ? (
          <>
            <Card style={styles.card}>
              <Row label="Income" value={money(combine(pl.income.total))} />
              <Row label="Expenses" value={money(combine(pl.expense.total))} />
              <Row label={profit < 0 ? 'Loss' : 'Profit'} value={money(Math.abs(profit))} strong danger={profit < 0} />
            </Card>
            <Subtitle>Income</Subtitle>
            <Card style={styles.tree}>{tree(pl.income.rows)}</Card>
            <Subtitle>Expenses</Subtitle>
            <Card style={styles.tree}>{tree(pl.expense.rows)}</Card>
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );

  function tree(rows: Parameters<typeof buildTree>[0]) {
    const nodes = buildTree(rows, 'sum');
    return nodes.length ? <AccountTree nodes={nodes} money={money} /> : <Muted style={styles.none}>Nothing in this period.</Muted>;
  }
}

function Row({ label, value, strong, danger }: { label: string; value: string; strong?: boolean; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <Muted style={styles.rowLabel}>{label}</Muted>
      <Text style={[styles.rowValue, strong && styles.strong, danger && styles.danger]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  card: { gap: spacing.xs },
  tree: { paddingVertical: spacing.xs, paddingHorizontal: 0 },
  none: { padding: spacing.md },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, minHeight: 28, alignItems: 'center' },
  rowLabel: { fontSize: typography.size.sm },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  strong: { fontWeight: '700', fontSize: typography.size.lg },
  danger: { color: colors.danger },
});

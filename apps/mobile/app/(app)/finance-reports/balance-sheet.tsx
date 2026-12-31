import { useState } from 'react';
import { ActivityIndicator, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { AccountTree } from '@/components/AccountTree';
import { ErrorState } from '@/components/ErrorState';
import { FilterChips } from '@/components/FilterChips';
import { Button, Card, Input, Muted, Screen, Subtitle, KeyboardAvoider } from '@/components/ui';
import { useBalanceSheet } from '@/hooks/use-finance-reports';
import { useFiscalYearStart, useMoney } from '@/hooks/use-party-money';
import { buildTree, combine, isBalanced, isZero } from '@/lib/report-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import { fiscalYear, isDate, todayString, type DateRange } from '@/lib/periods';
import { colors, spacing, typography } from '@/theme';

/**
 * Balance sheet (mobile roadmap 2.2, N2): assets, liabilities and equity as of today or a picked
 * date, by account group, from the server's report; "Balanced" when they agree.
 */
export default function BalanceSheetScreen() {
  const fyStart = useFiscalYearStart();
  const money = useMoney();
  const [mode, setMode] = useState<'today' | 'date'>('today');
  const [picked, setPicked] = useState('');
  const [asOf, setAsOf] = useState(todayString());
  const [error, setError] = useState<string | null>(null);
  const range: DateRange = { from: fiscalYear(asOf, fyStart).from, to: asOf };
  const query = useBalanceSheet(range);
  const bs = query.data;

  function show() {
    if (!isDate(picked.trim())) return setError('Enter the date as YYYY-MM-DD.');
    setError(null);
    setAsOf(picked.trim());
  }

  const tree = (rows: Parameters<typeof buildTree>[0]) => {
    const nodes = buildTree(rows, 'last');
    return nodes.length ? <AccountTree nodes={nodes} money={money} /> : <Muted style={styles.none}>Nothing here.</Muted>;
  };

  return (
    <Screen style={styles.screen}>
      <KeyboardAvoider>
      <ScrollView contentContainerStyle={styles.content} refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}>
        <FilterChips
          options={[{ value: 'today', label: 'Today' }, { value: 'date', label: 'Pick a date' }]}
          value={mode}
          onChange={(v) => {
            setMode(v as 'today' | 'date');
            if (v === 'today') setAsOf(todayString());
          }}
        />
        {mode === 'date' ? (
          <View style={styles.pick}>
            <View style={styles.flex}><Input label="As of" placeholder="YYYY-MM-DD" value={picked} onChangeText={setPicked} keyboardType="numbers-and-punctuation" maxLength={10} /></View>
            <Button label="Show" size="sm" variant="secondary" fullWidth={false} onPress={show} />
          </View>
        ) : null}
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        <Muted>{`As of ${formatDate(asOf)}`}</Muted>

        {query.isPending ? (
          <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
        ) : query.isError ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load the balance sheet.')} onRetry={() => query.refetch()} />
        ) : bs ? (
          <>
            <Card style={styles.card}>
              <Row label="Assets" value={money(combine(bs.asset.total, 'last'))} strong />
              <Row label="Liabilities" value={money(combine(bs.liability.total, 'last'))} />
              <Row label="Equity" value={money(combine(bs.equity.total, 'last'))} />
              {!isZero(combine(bs.provisionalProfit, 'last')) ? <Row label="Profit this year (not yet closed)" value={money(combine(bs.provisionalProfit, 'last'))} /> : null}
              <Row label="Liabilities and equity" value={money(combine(bs.totalLiabilitiesAndEquity, 'last'))} strong />
              <View style={styles.status}>
                <Ionicons name={isBalanced(bs) ? 'checkmark-circle' : 'alert-circle'} size={18} color={isBalanced(bs) ? colors.success : colors.danger} />
                <Text style={[styles.statusText, !isBalanced(bs) && styles.danger]}>
                  {isBalanced(bs) ? 'Balanced' : `Out by ${money(Math.abs(Number(combine(bs.difference, 'last'))))}. Check the books on the website.`}
                </Text>
              </View>
            </Card>
            <Subtitle>Assets</Subtitle>
            <Card style={styles.tree}>{tree(bs.asset.rows)}</Card>
            <Subtitle>Liabilities</Subtitle>
            <Card style={styles.tree}>{tree(bs.liability.rows)}</Card>
            <Subtitle>Equity</Subtitle>
            <Card style={styles.tree}>{tree(bs.equity.rows)}</Card>
          </>
        ) : null}
      </ScrollView>
      </KeyboardAvoider>
    </Screen>
  );
}

function Row({ label, value, strong }: { label: string; value: string; strong?: boolean }) {
  return (
    <View style={styles.row}>
      <Muted style={styles.rowLabel}>{label}</Muted>
      <Text style={[styles.rowValue, strong && styles.strong]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.md, paddingBottom: spacing.xl },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  pick: { flexDirection: 'row', gap: spacing.sm, alignItems: 'flex-end' },
  flex: { flex: 1 },
  error: { color: colors.dangerSolid, fontSize: 14 },
  card: { gap: spacing.xs },
  tree: { paddingVertical: spacing.xs, paddingHorizontal: 0 },
  none: { padding: spacing.md },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md, minHeight: 28, alignItems: 'center' },
  rowLabel: { fontSize: typography.size.sm, flexShrink: 1 },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  strong: { fontWeight: '700' },
  status: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, marginTop: spacing.xs },
  statusText: { color: colors.success, fontSize: typography.size.sm, fontWeight: '600', flex: 1 },
  danger: { color: colors.danger },
});

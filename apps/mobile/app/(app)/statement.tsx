import { useState } from 'react';
import { ActivityIndicator, FlatList, StyleSheet, Text, View } from 'react-native';
import { useLocalSearchParams } from 'expo-router';
import { Card, EmptyState, Muted, Screen, Subtitle } from '@/components/ui';
import { ErrorState } from '@/components/ErrorState';
import { PdfDownloadButton } from '@/components/PdfDownloadButton';
import { PeriodPicker } from '@/components/PeriodPicker';
import { ShopChips } from '@/components/ShopChips';
import { useShops, useSoleShop } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { useAccountingAccess, useFiscalYearStart, useMoney, useStatement } from '@/hooks/use-party-money';
import { balanceText, kindLabel, statementFileName, statementPdfUrl, statementShop, type PartyType } from '@/lib/party-money';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatDate } from '@/lib/format';
import type { DateRange } from '@/lib/periods';
import { colors, spacing, typography } from '@/theme';

/**
 * A customer's or supplier's statement (mobile roadmap 2.2, N1): opening balance, every entry with
 * its running balance, and the closing balance, for a period. "Share as PDF" opens the phone's
 * share sheet (approved choice 3) with the website's statement template. A supplier's statement is
 * for one shop, which is asked for when the person is not tied to one.
 */
export default function StatementScreen() {
  const params = useLocalSearchParams<{ type?: string; id?: string; name?: string }>();
  const type: PartyType = params.type === 'SUPPLIER' ? 'SUPPLIER' : 'CUSTOMER';
  const id = params.id ?? '';
  const name = params.name ?? (type === 'CUSTOMER' ? 'Customer' : 'Supplier');
  const fyStart = useFiscalYearStart();
  const access = useAccountingAccess();
  const money = useMoney();
  const [range, setRange] = useState<DateRange | null>(null);
  const ownShopId = useAuthStore((s) => s.user?.shopId);
  const [picked, setPicked] = useState('');
  const shop = statementShop(type, ownShopId, picked);
  const shopList = useShops();
  const shops = (shopList.data ?? []).filter((s) => s.isActive);
  useSoleShop(shops, picked, setPicked);
  const query = useStatement(type, id, range, { id: shop.shopId, ready: shop.ready });
  const pdfUrl = range ? statementPdfUrl(type, id, range) : null;

  return (
    <Screen style={styles.screen}>
      <FlatList
        data={query.data?.entries ?? []}
        keyExtractor={(item, index) => `${item.reference}-${index}`}
        contentContainerStyle={styles.content}
        ListHeaderComponent={
          <View style={styles.header}>
            <Text style={styles.title} accessibilityRole="header">{name}</Text>
            <PeriodPicker kinds={['this-month', 'last-month', 'this-fy', 'custom']} initial="this-fy" fyStartMonth={fyStart} onChange={(r) => setRange(r)} />
            {shop.mustPick && shops.length > 1 ? <ShopChips shops={shops} value={picked} onChange={setPicked} /> : null}
            {shop.mustPick && !picked && shops.length > 1 ? <Muted>Choose the shop this statement is for.</Muted> : null}
            {shop.mustPick && shops.length === 0 ? (
              shopList.isPending ? (
                <ActivityIndicator color={colors.primary} />
              ) : shopList.isError ? (
                <ErrorState message={getApiErrorMessage(shopList.error, 'Could not load your shops.')} onRetry={() => void shopList.refetch()} />
              ) : (
                <Muted>No shop to show this statement for.</Muted>
              )
            ) : null}
            {range ? <Muted>{`${formatDate(range.from)} – ${formatDate(range.to)}`}</Muted> : null}
            {query.data ? (
              <Card style={styles.card}>
                <Row label="Opening balance" value={money(query.data.openingBalance)} />
                <Row label="Closing balance" value={money(Math.abs(query.data.closingBalance))} strong />
                <Muted style={styles.balanceText}>{balanceText(type, query.data.closingBalance)}</Muted>
              </Card>
            ) : null}
            {access.statementPdf && shop.pdf && pdfUrl && query.data ? <PdfDownloadButton url={pdfUrl} filename={statementFileName(name, range!)} label="Share as PDF" /> : null}
            {query.data?.entries.length ? <Subtitle>Entries</Subtitle> : null}
          </View>
        }
        ListEmptyComponent={
          query.isFetching && !query.data ? (
            <View style={styles.loading}><ActivityIndicator color={colors.primary} /></View>
          ) : query.isError ? (
            <ErrorState message={getApiErrorMessage(query.error, 'Could not load the statement.')} onRetry={() => query.refetch()} />
          ) : query.data ? (
            <EmptyState icon="document-text-outline" message="Nothing in this period." />
          ) : undefined
        }
        renderItem={({ item }) => (
          <Card style={styles.entry}>
            <View style={styles.entryHead}>
              <Text style={styles.entryTitle}>{`${kindLabel(item.type)} · ${item.reference}`}</Text>
              <Text style={styles.entryBalance}>{money(item.balance)}</Text>
            </View>
            <Muted style={styles.small}>{[formatDate(item.date), item.description && item.description !== kindLabel(item.type) ? item.description : null].filter(Boolean).join(' · ')}</Muted>
            <View style={styles.entryAmounts}>
              {item.debit ? <Muted style={styles.small}>{`Debit ${money(item.debit)}`}</Muted> : null}
              {item.credit ? <Muted style={styles.small}>{`Credit ${money(item.credit)}`}</Muted> : null}
            </View>
          </Card>
        )}
      />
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
  content: { gap: spacing.sm, paddingBottom: spacing.xl },
  header: { gap: spacing.md },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  card: { gap: spacing.xs },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  rowLabel: { fontSize: typography.size.sm },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  strong: { fontWeight: '700', fontSize: typography.size.lg },
  balanceText: { textAlign: 'right', fontSize: typography.size.sm },
  entry: { gap: 2 },
  entryHead: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  entryTitle: { flex: 1, fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  entryBalance: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  entryAmounts: { flexDirection: 'row', gap: spacing.md },
  small: { fontSize: typography.size.xs },
});

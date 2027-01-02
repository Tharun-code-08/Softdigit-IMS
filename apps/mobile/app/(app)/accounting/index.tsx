import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { router, type Href } from 'expo-router';
import { AppBar } from '@/components/AppBar';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { LeftOff } from '@/components/home/LeftOff';
import { ListGroup } from '@/components/ListGroup';
import { ErrorState } from '@/components/ErrorState';
import { HomeSearch } from '@/components/HomeSearch';
import { JobButtons } from '@/components/JobButtons';
import { NotSentYet } from '@/components/NotSentYet';
import { ApprovalsWaiting, useRefreshApprovalsWaiting } from '@/components/ApprovalsWaiting';
import { StaleNotice } from '@/components/StaleNotice';
import { useJobs } from '@/hooks/use-apps';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { MAIN_JOBS } from '@/lib/apps/jobs';
import { Card, EmptyState, IconCircle, ListRow, Muted, Screen } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useFinanceOverview } from '@/hooks/use-finance-overview';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useListShop } from '@/hooks/use-shop-scope';
import { isEmpty, isNegative, lateText, overdueRoute, showBooksSetupNote, tileRoute, type Books, type OverdueItem, type Side } from '@/lib/accounting-home';
import { formatDate, formatMoney } from '@/lib/format';
import { MONEY_WORDS } from '@/lib/home-words';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * Accounting home (mobile roadmap 2.1, M2): what customers owe, what you owe, cash and bank, and
 * this month's sales and profit, and the value of the stock, from the server's finance overview. Each card shows only what this
 * person may see. The totals cover all the shops they may see, whichever they work in.
 */
export default function AccountingHome() {
  const query = useFinanceOverview();
  const room = useAskAiRoom();
  const refreshApprovals = useRefreshApprovalsWaiting();
  const config = useMobileConfig();
  const role = useAuthStore((s) => s.user?.role);
  const jobs = useJobs('accounting').slice(0, MAIN_JOBS);
  const seesAccounts = useActionContext().sees('cash-bank');
  const currency = config.data?.regional?.currency ?? 'INR';
  const money = (v: string | null | undefined) => formatMoney(v ?? 0, currency);
  const o = query.data;
  /** The one shop that the lists behind the cards show. */
  const { shown: listed } = useListShop();
  const setupNote = (books: Books | null) => showBooksSetupNote(books, !!config.data?.modules.accounting?.usable, role);

  return (
    <Screen style={styles.screen}>
      <AppBar title={MONEY_WORDS.title} subtitle={o?.asOf ? MONEY_WORDS.asOf(formatDate(o.asOf)) : undefined} app="accounting" hasSearch />
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: spacing['2xl'] + room }]} refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => { refreshApprovals(); void query.refetch(); }} />}>
        <HomeSearch app="accounting" />
        <JobButtons jobs={jobs} />
        <ApprovalsWaiting />
        <NotSentYet />
        <LeftOff app="accounting" />
        {query.isPending ? (
          <DetailSkeleton />
        ) : !o ? (
          <ErrorState message={MONEY_WORDS.failed} onRetry={() => query.refetch()} />
        ) : isEmpty(o) && !setupNote(null) ? (
          <EmptyState icon="calculator-outline" message={MONEY_WORDS.nothing} />
        ) : (
          <>
            {query.isError ? <StaleNotice onRetry={() => void query.refetch()} /> : null}
            {listed ? <Muted>{MONEY_WORDS.allShops(listed)}</Muted> : null}
            {o.receivables ? <SideCard title={MONEY_WORDS.receive} icon="arrow-down-circle-outline" side={o.receivables} money={money} settledLabel={MONEY_WORDS.received} route={tileRoute('receive')} opens={MONEY_WORDS.receiveOpens} /> : null}
            {o.payables ? <SideCard title={MONEY_WORDS.pay} icon="arrow-up-circle-outline" side={o.payables} money={money} settledLabel={MONEY_WORDS.paid} route={tileRoute('pay')} opens={MONEY_WORDS.payOpens} /> : null}

            {o.books ? <CashCard amount={money(o.books.cashAndBank)} isBelow={isNegative(o.books.cashAndBank)} isOpen={seesAccounts} /> : null}
            {o.stockValue !== null ? (
              <Card style={styles.card}>
                <Muted style={styles.cardTitle}>{MONEY_WORDS.stock}</Muted>
                <Text style={[styles.big, isNegative(o.stockValue) && styles.negative]}>{money(o.stockValue)}</Text>
                <Muted style={styles.small}>{MONEY_WORDS.stockAbout}</Muted>
              </Card>
            ) : null}
            {o.books ? (
              <Card style={styles.card}>
                <Muted style={styles.cardTitle}>{MONEY_WORDS.month}</Muted>
                <Row label={MONEY_WORDS.sales} value={money(o.books.incomeMonthToDate)} />
                <Row label={MONEY_WORDS.expenses} value={money(o.books.expenseMonthToDate)} />
                <Row label={isNegative(o.books.profitMonthToDate) ? MONEY_WORDS.loss : MONEY_WORDS.profit} value={money(o.books.profitMonthToDate)} strong negative={isNegative(o.books.profitMonthToDate)} />
              </Card>
            ) : setupNote(o.books) ? (
              <Card style={styles.note}>
                <Ionicons name="information-circle-outline" size={22} color={colors.info} />
                <Text style={styles.noteText}>{MONEY_WORDS.setUp}</Text>
              </Card>
            ) : null}

            <OverdueList title={MONEY_WORDS.lateCustomers} items={o.receivables?.mostOverdue ?? []} money={money} side="receive" />
            <OverdueList title={MONEY_WORDS.lateSuppliers} items={o.payables?.mostOverdue ?? []} money={money} side="pay" />
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function SideCard({ title, icon, side, money, settledLabel, route, opens }: { title: string; icon: keyof typeof Ionicons.glyphMap; side: Side; money: (v: string | null) => string; settledLabel: string; route: string | null; /** The list behind it, as its page is called. */ opens: string }) {
  const overdue = MONEY_WORDS.overdue(side.overdueCount);
  const dueSoon = MONEY_WORDS.dueSoon(side.dueIn7DaysCount);
  const body = (
    <Card style={styles.card}>
      <View style={styles.cardHead}>
        <IconCircle name={icon} tone="primary" size={32} />
        <Muted style={[styles.cardTitle, styles.flex]}>{title}</Muted>
        {route ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
      </View>
      <Text style={styles.big}>{money(side.open)}</Text>
      <Muted style={styles.small}>{MONEY_WORDS.open(side.openCount)}</Muted>
      <Row label={overdue} value={money(side.overdue)} negative={side.overdueCount > 0} isSaid={route !== null} />
      <Row label={dueSoon} value={money(side.dueIn7Days)} isSaid={route !== null} />
      {side.settledThisMonth !== null ? <Row label={settledLabel} value={money(side.settledThisMonth)} isSaid={route !== null} /> : null}
    </Card>
  );
  return route ? (
    <Pressable onPress={() => router.push(route as Href)} accessibilityRole="button" accessibilityLabel={MONEY_WORDS.spoken([`${title}: ${money(side.open)}`, MONEY_WORDS.open(side.openCount), `${overdue}: ${money(side.overdue)}`, `${dueSoon}: ${money(side.dueIn7Days)}`, ...(side.settledThisMonth === null ? [] : [`${settledLabel}: ${money(side.settledThisMonth)}`])], opens)}>
      {body}
    </Pressable>
  ) : (
    body
  );
}

/** `isOpen`: this person may see the accounts behind it. */
function CashCard({ amount, isBelow, isOpen }: { amount: string; isBelow: boolean; isOpen: boolean }) {
  const body = (
    <Card style={styles.card}>
      <View style={styles.cardLine}>
        <Muted style={[styles.cardTitle, styles.flex]}>{MONEY_WORDS.cash}</Muted>
        {isOpen ? <Ionicons name="chevron-forward" size={18} color={colors.muted} /> : null}
      </View>
      <Text style={[styles.big, isBelow && styles.negative]}>{amount}</Text>
    </Card>
  );
  if (!isOpen) return body;
  return (
    <Pressable onPress={() => router.push('/cash-bank' as Href)} accessibilityRole="button" accessibilityLabel={MONEY_WORDS.spoken([`${MONEY_WORDS.cash}: ${amount}`], MONEY_WORDS.cashOpens)}>
      {body}
    </Pressable>
  );
}

function OverdueList({ title, items, money, side }: { title: string; items: OverdueItem[]; money: (v: string) => string; side: 'receive' | 'pay' }) {
  if (!items.length) return null;
  return (
    <ListGroup title={title}>
      {items.map((item) => {
        const route = overdueRoute(side, item);
        return (
          <ListRow
            key={item.id}
            title={item.partyName}
            subtitle={`${item.number} · ${lateText(item.daysOverdue)}`}
            right={<Text style={styles.rowAmount}>{money(item.open)}</Text>}
            onPress={route ? () => router.push(route as Href) : undefined}
          />
        );
      })}
    </ListGroup>
  );
}

/** `isSaid`: the card around it says the row already. */
function Row({ label, value, strong, negative, isSaid = false }: { label: string; value: string; strong?: boolean; negative?: boolean; isSaid?: boolean }) {
  return (
    <View style={styles.row} accessible={!isSaid}>
      <Muted style={styles.rowLabel}>{label}</Muted>
      <Text style={[styles.rowValue, strong && styles.strong, negative && styles.negative]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, gap: spacing.md },
  flex: { flex: 1 },
  card: { gap: spacing.xs },
  cardHead: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, marginBottom: spacing.xs },
  cardLine: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  cardTitle: { fontSize: typography.size.sm, fontWeight: '600' },
  big: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  small: { fontSize: typography.size.xs, marginBottom: spacing.xs },
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, minHeight: 24, alignItems: 'center' },
  rowLabel: { fontSize: typography.size.sm, flexShrink: 1 },
  rowValue: { fontSize: typography.size.base, color: colors.text },
  strong: { fontWeight: '700' },
  negative: { color: colors.danger },
  rowAmount: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  note: { flexDirection: 'row', gap: spacing.sm, alignItems: 'center' },
  noteText: { flex: 1, color: colors.text, fontSize: typography.size.sm },
});

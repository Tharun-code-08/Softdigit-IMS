import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HeadedList } from '@/components/kit/HeadedList';
import { FoldedRow } from '@/components/kit/ListPage';
import { Buttons, Locked, NotUpToDate } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { DaysChips } from '@/components/reports/DaysChips';
import { ReportTiles } from '@/components/ReportTiles';
import { Button, Muted, Screen, Subtitle } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { usePageEnd } from '@/hooks/use-page-end';
import { usePlanHas } from '@/hooks/use-plan';
import { usePulled } from '@/hooks/use-pulled';
import { useReportDays } from '@/hooks/use-report-days';
import { useDailySales, useSalesFigures } from '@/hooks/use-reports';
import { useShopScope } from '@/hooks/use-shop-scope';
import { countText } from '@/lib/accounting-home';
import { describeError } from '@/lib/errors';
import { formatDate, formatMoney } from '@/lib/format';
import { homePlan, ordersText } from '@/lib/home/blocks';
import { reportKeys } from '@/lib/query-keys';
import type { DaysKind } from '@/lib/report-days';
import { shopsShown } from '@/lib/stock-reports';
import { spacing } from '@/theme';

const KINDS: readonly DaysKind[] = ['today', 'yesterday', 'last-7-days', 'this-month', 'last-month', 'last-30-days'];

/** The bills of some days, in the shop that the amounts are of. */
const billsPage = ({ from, to, shopId }: { from: string; to: string; shopId: string }) => `/invoices?from=${from}&to=${to}${shopId ? `&shop=${shopId}` : ''}` as Href;

/** Reports › Sales: what was sold in the days chosen, as Home says it for today, and with the larger plan day by day. */
export default function SalesReportScreen() {
  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <SalesReport />
      </Screen>
    </PermissionGate>
  );
}

function SalesReport() {
  const now = useActionContext();
  const { sees } = now;
  // As on Home.
  const plan = homePlan({ ...now, modules: useMobileConfig({ passive: true }).data?.modules });
  const room = useAskAiRoom();
  const end = usePageEnd();
  const asked = useReportDays('today');
  const { days } = asked;
  // Who is bound to shops gets the sums of one at a time from the server: so the rows below are those of the same one.
  const { shops, figuresShopId: shopId } = useShopScope();
  const figures = useSalesFigures(shopId, days);
  const hasDays = usePlanHas('enterprise_reports') && plan.sales;
  const rows = useDailySales(shopId, days, hasDays);
  const { pulled, pull } = usePulled(figures.refetch);
  const period = figures.refused ? null : figures.data?.period;
  const money = (amount: number) => formatMoney(amount, figures.data?.currency);
  const isOfSeveral = shops.length > 1 && !shopId;

  const head = (
    <View style={styles.head}>
      <DaysChips kinds={KINDS} of={asked} />
      {shops.length > 1 ? <Muted>{shopsShown(shops, shopId)}</Muted> : null}
      {period ? (
        <>
          <NotUpToDate query={figures} />
          <ReportTiles
            tiles={[
              ...(plan.sales ? [{ label: 'Sales', value: money(period.sales), caption: countText(period.bills, 'bill') }, { label: 'Returned', value: money(period.returned) }] : []),
              ...(plan.purchases ? [{ label: 'Purchases', value: money(period.purchases), caption: ordersText(period) }] : []),
            ]}
          />
          <Buttons>
            {sees('invoices') ? <Button label="See the bills" icon="receipt-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(billsPage({ ...days, shopId }))} /> : null}
            {sees('purchase-orders') ? <Button label="See the purchase orders" icon="document-text-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(`/purchase-orders${shopId ? `?shop=${shopId}` : ''}` as Href)} /> : null}
          </Buttons>
          <Muted>{[plan.sales ? 'Sales are all bills of these days but void ones, with tax.' : null, plan.purchases ? 'Purchases are the confirmed orders.' : null].filter(Boolean).join(' ')}</Muted>
        </>
      ) : figures.refused ? <Locked>{figures.refused}</Locked>
        : figures.isError ? <ErrorState message={`Could not load the sales. ${describeError(figures.error).message}`} onRetry={() => void figures.refetch()} />
        : figures.data ? <Muted>The sales of these days can’t be shown here yet.</Muted>
        : <DetailSkeleton />}
      {hasDays && !figures.refused ? <Subtitle>Day by day</Subtitle> : null}
    </View>
  );

  if (!hasDays || figures.refused) {
    return (
      <ScrollView contentContainerStyle={{ paddingBottom: end + room }} refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} />}>
        {head}
      </ScrollView>
    );
  }
  return (
    <HeadedList
      list={rows}
      about="the sales by day"
      head={head}
      readAgain={[...reportKeys.all, 'sales']}
      empty={{ icon: 'receipt-outline', title: 'No sales', message: 'Nothing was billed or paid in these days.' }}
      renderItem={({ day, shopId: of, currency, bills, sales, returned, tax, averageBill, cash, upi, card, other }) => {
        const inCurrency = (amount: number) => formatMoney(amount, currency);
        return (
          <FoldedRow
            title={[formatDate(day), isOfSeveral ? shops.find(({ id }) => id === of)?.shopName : null].filter(Boolean).join(' · ')}
            text={`${inCurrency(sales)}, ${countText(bills, 'bill')}`}
            facts={[
              { label: 'Returned', value: inCurrency(returned) },
              { label: 'Average bill', value: inCurrency(averageBill) },
              { label: 'Tax', value: inCurrency(tax) },
              { label: 'Paid in cash', value: inCurrency(cash) },
              { label: 'Paid by UPI', value: inCurrency(upi) },
              { label: 'Paid by card', value: inCurrency(card) },
              { label: 'Paid in other ways', value: inCurrency(other) },
            ]}
            open={sees('invoices') ? { label: 'See the bills', onPress: () => router.push(billsPage({ from: day, to: day, shopId: of })) } : undefined}
          />
        );
      }}
    />
  );
}

const styles = StyleSheet.create({ screen: { paddingBottom: 0 }, head: { gap: spacing.md } });

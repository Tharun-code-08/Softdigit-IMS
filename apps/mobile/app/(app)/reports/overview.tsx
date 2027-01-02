import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { ColumnChart, DonutChart } from '@/components/charts';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { Locked, NotUpToDate, Section } from '@/components/kit/Parts';
import { PermissionGate } from '@/components/PermissionGate';
import { KpiTile, Muted, Screen } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { FIGURES_OFF, useDashboard, useSeesDashboard, type DashboardSummary } from '@/hooks/use-dashboard';
import { usePageEnd } from '@/hooks/use-page-end';
import { usePulled } from '@/hooks/use-pulled';
import { useShopScope } from '@/hooks/use-shop-scope';
import { countText } from '@/lib/accounting-home';
import { describeError } from '@/lib/errors';
import { ordersToReceivePage } from '@/lib/purchase-order-list';
import { monthTrend, shopsShown } from '@/lib/stock-reports';
import { colors, spacing } from '@/theme';

/** Reports › Stock at a glance: how many products there are and of what kinds, and what came in and went out month by month. Of the same answer as Home. */
export default function StockOverviewScreen() {
  const isOn = useSeesDashboard();
  const query = useDashboard();
  const room = useAskAiRoom();
  const end = usePageEnd();
  const { shops, figuresShopId } = useShopScope();
  const { pulled, pull } = usePulled(query.refetch);
  const data = !isOn || query.refused ? undefined : query.data;
  return (
    <PermissionGate permission="report:view">
      <Screen style={styles.screen}>
        <ScrollView contentContainerStyle={[styles.content, { paddingBottom: end + room }]} refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.primary} />}>
          {shops.length > 1 ? <Muted>{shopsShown(shops, figuresShopId)}</Muted> : null}
          {data ? (
            <>
              <NotUpToDate query={query} />
              <Overview data={data} shopId={figuresShopId} />
            </>
          ) : !isOn || query.refused ? <Locked>{query.refused ?? FIGURES_OFF}</Locked>
            : query.isError ? <ErrorState message={`Could not load the figures. ${describeError(query.error).message}`} onRetry={() => void query.refetch()} />
            : <DetailSkeleton />}
        </ScrollView>
      </Screen>
    </PermissionGate>
  );
}

function Overview({ data, shopId }: { data: DashboardSummary; shopId: string }) {
  const { sees } = useActionContext();
  const { monthlyMovement: months, categoryBreakdown, totalProducts } = data;
  const received = months.map(({ receipts }) => receipts);
  const issued = months.map(({ issues }) => issues);
  const opens = (link: string, page: string) => (sees(link) ? () => router.push(page as Href) : undefined);
  return (
    <>
      <View style={styles.tiles}>
        <KpiTile label="Products" value={totalProducts} caption={countText(data.totalWarehouses, 'storage area')} />
        <KpiTile label="Orders to receive" value={data.pendingPO} caption="Not fully received" onPress={opens('purchase-orders', ordersToReceivePage(shopId))} />
        <KpiTile label="Goods received" value={received[received.length - 1] ?? 0} caption={monthTrend(received)} onPress={opens('goods-receipts', '/goods-receipts')} />
        <KpiTile label="Goods issued" value={issued[issued.length - 1] ?? 0} caption={monthTrend(issued)} onPress={opens('goods-issues', '/goods-issues')} />
      </View>
      {categoryBreakdown.length > 0 ? (
        <Section title="Products by category">
          <DonutChart
            layout="side"
            size={124}
            thickness={18}
            segments={categoryBreakdown.map(({ category, count }) => ({ label: category, value: count }))}
            centerLabel="Products"
            centerValue={String(totalProducts)}
          />
        </Section>
      ) : null}
      {months.length > 0 ? (
        <Section title="Stock movement">
          <ColumnChart
            height={110}
            periods={months.map(({ month }) => month.slice(0, 3))}
            series={[
              { label: 'Receipts', color: colors.chart1, values: received },
              { label: 'Issues', color: colors.chart3, values: issued },
            ]}
          />
        </Section>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  content: { gap: spacing.md },
  tiles: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
});

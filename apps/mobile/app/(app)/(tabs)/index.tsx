import { Linking, RefreshControl, ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { getWebOrigin } from '@/api/client';
import { AppBar } from '@/components/AppBar';
import { AtTheTill } from '@/components/home/AtTheTill';
import { Figures } from '@/components/home/Figures';
import { LeftOff } from '@/components/home/LeftOff';
import { WaitingForYou } from '@/components/home/WaitingForYou';
import { HomeSearch } from '@/components/HomeSearch';
import { JobButtons } from '@/components/JobButtons';
import { ListGroup } from '@/components/ListGroup';
import { IconCircle, ListRow, Screen } from '@/components/ui';
import { useActionContext } from '@/hooks/use-actions';
import { useCanMake, useJobs, useUsableApps } from '@/hooks/use-apps';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { useDashboard } from '@/hooks/use-dashboard';
import { ewayKeys } from '@/hooks/use-eway-bills';
import { useStockCounts } from '@/hooks/use-home-counts';
import { useMobileConfig } from '@/hooks/use-mobile-config';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useMyShift } from '@/hooks/use-pos';
import { usePulled } from '@/hooks/use-pulled';
import { useShopScope } from '@/hooks/use-shop-scope';
import { MAIN_JOBS } from '@/lib/apps/jobs';
import { homePlan, stockWaits } from '@/lib/home/blocks';
import { hrKeys } from '@/lib/hr/hr-keys';
import { clockOf } from '@/lib/kit/clock';
import { approvalKeys, dashboardKeys, leftOffKeys, poKeys, posKeys, reportKeys, waitingKeys } from '@/lib/query-keys';
import { colors, spacing } from '@/theme';

/** By the clock of the company, as the figures below are those of its day. */
function greeting(now = new Date()): string {
  const hour = Number(clockOf(now).time.slice(0, 2));
  return hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
}

/** What a pull reads again. */
const ON_HOME = [dashboardKeys.all, approvalKeys.all, posKeys.all, ewayKeys.lists(), reportKeys.all, poKeys.lists(), hrKeys.attendance, leftOffKeys.all, waitingKeys.all];

/** The Home of Inventory. Each part asks for its right, and not for a role (lib/home/blocks). */
export default function HomeScreen() {
  const client = useQueryClient();
  const room = useAskAiRoom();
  const readOnly = useReadOnlyPlan();
  const now = useActionContext();
  const modules = useMobileConfig({ passive: true }).data?.modules;
  const plan = homePlan({ ...now, modules });
  const apps = useUsableApps();
  const seesHr = apps.includes('inventory') && apps.includes('hr') && now.sees('hr-approvals');

  const { shops, shopId, across, figuresShopId } = useShopScope();
  const shift = useMyShift(plan.till ? shopId : '');
  // The one big button above them makes a sale then.
  const jobs = useJobs('inventory').filter(({ id }) => shift === null || id !== 'pos').slice(0, MAIN_JOBS);

  const summary = useDashboard();
  const figures = summary.refused ? undefined : summary.data;
  const counts = useStockCounts(plan, figuresShopId, { data: figures, isError: summary.isError });
  const isNew = !readOnly && figures?.totalProducts === 0;
  const canReceive = useCanMake('goods-receipts');
  const { pulled, pull } = usePulled(() => Promise.all(ON_HOME.map((queryKey) => client.refetchQueries({ queryKey, type: 'active' }))));

  return (
    <Screen style={styles.screen}>
      <AppBar title={greeting()} hasSearch />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing['2xl'] + room }]}
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.primary} />}
      >
        <HomeSearch app="inventory" />
        {shift ? <AtTheTill shift={shift} shopId={shopId} shopName={shops.length > 1 ? shops.find(({ id }) => id === shopId)?.shopName : undefined} canSell={!readOnly} /> : null}
        <JobButtons jobs={jobs} />
        {/* The sales of today come first: they are to be seen without scrolling. The bar on top says "All shops" then, and the figures are those of one. */}
        <Figures plan={plan} summary={summary} counts={counts} shopId={figuresShopId} shopName={across ? shops.find(({ id }) => id === figuresShopId)?.shopName : undefined}>
          <WaitingForYou seesHr={seesHr} others={isNew || summary.isError ? 'unknown' : stockWaits(plan, counts)} />
        </Figures>
        <LeftOff app="inventory" />
        {isNew ? (
          <ListGroup title="Get started">
            <ListRow
              left={<IconCircle name="cube-outline" tone="default" size={36} />}
              title="Add your products"
              subtitle="Name, price and GST, with the stock you have now. Or import many at once on the website."
              onPress={() => (now.can('product:write') ? router.push('/products/new' as Href) : void Linking.openURL(`${getWebOrigin()}/products`))}
            />
            {canReceive ? (
              <ListRow
                left={<IconCircle name="enter-outline" tone="default" size={36} />}
                title="Receive stock as it arrives"
                subtitle="Record what arrives from suppliers with a goods receipt."
                onPress={() => router.push('/goods-receipts/new' as Href)}
              />
            ) : null}
          </ListGroup>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base },
});

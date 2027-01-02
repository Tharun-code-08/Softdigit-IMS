import { useMemo } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getWebOrigin } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { useDashboard } from '@/hooks/use-dashboard';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useShopScope } from '@/hooks/use-shop-scope';
import { hasPermission } from '@/lib/permissions';
import { AppBar } from '@/components/AppBar';
import { HomeSearch } from '@/components/HomeSearch';
import { ListGroup } from '@/components/ListGroup';
import { NotSentYet } from '@/components/NotSentYet';
import { Badge, Button, IconCircle, ListRow, Muted, Screen, type Tone } from '@/components/ui';
import { ErrorState } from '@/components/ErrorState';
import { Locked } from '@/components/kit/Parts';
import { JobButtons } from '@/components/JobButtons';
import { ApprovalsWaiting, useRefreshApprovalsWaiting } from '@/components/ApprovalsWaiting';
import { useDocumentGroups, useJobs } from '@/hooks/use-apps';
import { useActionContext } from '@/hooks/use-actions';
import { useAskAiRoom } from '@/hooks/use-ask-ai';
import { MAIN_JOBS } from '@/lib/apps/jobs';
import { lowStockPage } from '@/lib/low-stock';
import { ordersToReceivePage } from '@/lib/purchase-order-list';
import { ColumnChart, DonutChart } from '@/components/charts';
import { recentActivity } from '@/lib/activity';
import { colors, radius, spacing, typography } from '@/theme';

type Attention = { key: string; icon: keyof typeof Ionicons.glyphMap; tone: Tone; title: string; detail: string; badge: string; route: Href | undefined };

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function HomeScreen() {
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const query = useDashboard();
  const room = useAskAiRoom();
  const canViewReports = hasPermission(user, 'report:view');
  const data = query.refused ? undefined : query.data;
  const { sees } = useActionContext();
  const hasDocuments = useDocumentGroups().length > 0;
  const jobs = useJobs('inventory').slice(0, MAIN_JOBS);
  const refreshApprovals = useRefreshApprovalsWaiting();
  const activity = useMemo(() => recentActivity(data, 5), [data]);
  const { across, figuresShopId } = useShopScope();
  // The bar on top says "All shops" then, and the figures are those of one.
  const figuresOf = across ? query.shopName : undefined;
  // Each opens the list that counts the same way, in the shop that the figures are of: so the number is that of the list.
  const ordersToReceive = sees('purchase-orders') ? (ordersToReceivePage(figuresShopId) as Href) : undefined;
  const lowStock = (sees('low-stock') ? lowStockPage(figuresShopId) : '/products?show=low_stock') as Href;

  // Only what actually needs action; zero counts are not shown.
  const attention: Attention[] = data
    ? ([
        data.lowStockCount > 0 && {
          key: 'low',
          icon: 'alert-circle-outline',
          tone: 'danger',
          title: 'Low stock',
          detail: `${plural(data.lowStockCount, 'product')} at or below minimum stock`,
          badge: plural(data.lowStockCount, 'item'),
          route: lowStock,
        },
        data.pendingPO > 0 && {
          key: 'po',
          icon: 'document-text-outline',
          tone: 'warning',
          title: 'Orders to receive',
          detail: `${plural(data.pendingPO, 'confirmed purchase order')}`,
          badge: plural(data.pendingPO, 'order'),
          route: ordersToReceive,
        },
        data.pendingGR > 0 && {
          key: 'gr',
          icon: 'enter-outline',
          tone: 'info',
          title: 'Draft receipts',
          detail: `${plural(data.pendingGR, 'receipt')} waiting to be posted`,
          badge: plural(data.pendingGR, 'draft'),
          route: '/goods-receipts?status=DRAFT',
        },
        data.pendingSO > 0 && {
          key: 'so',
          icon: 'cart-outline',
          tone: 'primary',
          title: 'Open sales orders',
          detail: `${plural(data.pendingSO, 'order')} to fulfil`,
          badge: plural(data.pendingSO, 'order'),
          route: '/sales-orders?status=CONFIRMED',
        },
      ].filter(Boolean) as Attention[])
    : [];

  const months = data?.monthlyMovement ?? [];
  const issuedNow = months[months.length - 1]?.issues ?? 0;
  const receivedNow = months[months.length - 1]?.receipts ?? 0;

  return (
    <Screen style={styles.screen}>
      <AppBar title={greeting()} hasSearch />
      <ScrollView
        contentContainerStyle={[styles.content, { paddingBottom: spacing['2xl'] + room }]}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => { refreshApprovals(); void query.onRefresh(); }} tintColor={colors.primary} />}
      >
        <HomeSearch app="inventory" />

        <JobButtons jobs={jobs} />

        <ApprovalsWaiting />

        <NotSentYet />

        {canViewReports && figuresOf && !query.refused ? <Muted style={styles.figuresOf}>{`The figures are of ${figuresOf}.`}</Muted> : null}
        {canViewReports ? (
          query.refused ? (
            <View style={styles.figuresOf}>
              <Locked>{figuresOf ? `${figuresOf}: ${query.refused}` : query.refused}</Locked>
            </View>
          ) : query.isError && !data ? (
            <ErrorState message="Could not load the dashboard." onRetry={() => void query.refetch()} />
          ) : !data ? (
            <View style={styles.kpiGrid}>
              {[0, 1, 2, 3].map((i) => (
                <View key={i} style={[styles.kpi, styles.kpiSkeleton]} />
              ))}
            </View>
          ) : (
            <View style={styles.kpiGrid}>
              <Kpi label="Products" value={String(data.totalProducts)} hint={plural(data.totalWarehouses, 'storage area')} />
              <Kpi label="Goods issued" value={String(issuedNow)} hint={trend(months.map((m) => m.issues))} onPress={() => router.push('/goods-issues' as Href)} />
              <Kpi label="Goods received" value={String(receivedNow)} hint={trend(months.map((m) => m.receipts))} onPress={() => router.push('/goods-receipts' as Href)} />
              <Kpi label="Orders to receive" value={String(data.pendingPO)} hint="Not fully received" onPress={ordersToReceive ? () => router.push(ordersToReceive) : undefined} />
            </View>
          )
        ) : null}

        {!readOnly && data && data.totalProducts === 0 ? (
          // A new workspace: what to do first, instead of an "all clear" that says nothing.
          <ListGroup title="Get started">
            <ListRow
              left={<IconCircle name="cube-outline" tone="default" size={36} />}
              title="Add your products"
              subtitle="Name, price and GST, with the stock you have now. Or import many at once on the website."
              onPress={() => (hasPermission(user, 'product:write') ? router.push('/products/new' as Href) : void Linking.openURL(`${getWebOrigin()}/products`))}
            />
            <ListRow
              left={<IconCircle name="enter-outline" tone="default" size={36} />}
              title="Receive stock as it arrives"
              subtitle="Record what arrives from suppliers with a goods receipt."
              onPress={() => router.push('/goods-receipts/new' as Href)}
            />
          </ListGroup>
        ) : null}

        {canViewReports && data ? (
          <>
            <ListGroup
              title="Needs attention"
              action={
                attention.length > 0 ? (
                  <Button label="View all" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push('/alerts' as Href)} />
                ) : undefined
              }
            >
              {attention.length === 0 ? (
                <View style={styles.allClear}>
                  <Ionicons name="checkmark-circle" size={22} color={colors.success} />
                  <Text style={styles.allClearText}>All clear. Nothing needs your attention right now.</Text>
                </View>
              ) : (
                attention.map((a) => (
                  <ListRow
                    key={a.key}
                    left={<IconCircle name={a.icon} tone={a.tone} size={36} />}
                    title={a.title}
                    subtitle={a.detail}
                    right={<Badge label={a.badge} tone={a.tone} />}
                    onPress={a.route ? () => router.push(a.route as Href) : undefined}
                  />
                ))
              )}
            </ListGroup>

            {data.categoryBreakdown.length > 0 ? (
              <Section title="Products by category">
                <DonutChart
                  layout="side"
                  size={124}
                  thickness={18}
                  segments={data.categoryBreakdown.map((c) => ({ label: c.category, value: c.count }))}
                  centerLabel="Products"
                  centerValue={String(data.totalProducts)}
                />
              </Section>
            ) : null}

            {months.length > 0 ? (
              <Section title="Stock movement">
                <ColumnChart
                  height={110}
                  periods={months.map((m) => m.month.slice(0, 3))}
                  series={[
                    { label: 'Receipts', color: colors.chart1, values: months.map((m) => m.receipts) },
                    { label: 'Issues', color: colors.chart3, values: months.map((m) => m.issues) },
                  ]}
                />
              </Section>
            ) : null}

            {activity.length > 0 ? (
              <ListGroup
                title="Recent activity"
                action={hasDocuments ? <Button label="View all" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push('/documents' as Href)} /> : undefined}
              >
                {activity.map((a) => (
                  <Link key={a.key} href={a.href as Href} asChild>
                    <ListRow
                      left={<IconCircle name={a.icon} tone="default" size={36} />}
                      title={a.title}
                      subtitle={a.subtitle}
                      right={<Badge {...a.status} />}
                    />
                  </Link>
                ))}
              </ListGroup>
            ) : null}
          </>
        ) : null}
      </ScrollView>
    </Screen>
  );
}

/** Change from last month for the trend hints. */
function trend(values: number[]): string {
  const current = values[values.length - 1] ?? 0;
  const previous = values[values.length - 2] ?? 0;
  if (previous === 0) return current > 0 ? 'New this month' : 'None this month';
  const change = Math.round(((current - previous) / previous) * 100);
  return `${change >= 0 ? '+' : ''}${change}% vs last month`;
}

function Kpi({ label, value, hint, onPress }: { label: string; value: string; hint?: string; onPress?: () => void }) {
  const body = (
    <>
      <Text style={styles.kpiLabel}>
        {label}
      </Text>
      <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      {hint ? (
        <Text style={styles.kpiHint}>
          {hint}
        </Text>
      ) : null}
    </>
  );
  if (!onPress) return <View style={styles.kpi}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.kpi, pressed && styles.kpiPressed]}
      accessibilityRole="button"
      accessibilityLabel={`${label}: ${value}${hint ? `, ${hint}` : ''}`}
    >
      {body}
    </Pressable>
  );
}

/** Compact titled analytics block on one surface. */
function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      <View style={styles.sectionBody}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base },
  figuresOf: { marginBottom: spacing.sm },
  kpiGrid: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginBottom: spacing.base },
  kpi: {
    flexBasis: '47%',
    flexGrow: 1,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.base,
  },
  kpiSkeleton: { height: 92, backgroundColor: colors.borderLight },
  kpiPressed: { backgroundColor: colors.pressed },
  kpiLabel: { fontSize: typography.size.sm, color: colors.muted, fontWeight: '500' },
  kpiValue: { fontSize: typography.size['3xl'], fontWeight: '700', color: colors.text, marginTop: spacing.xs },
  kpiHint: { fontSize: typography.size.xs, color: colors.muted, marginTop: 2 },
  allClear: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.base },
  allClearText: { flex: 1, fontSize: typography.size.base, color: colors.textSecondary },
  section: { marginBottom: spacing.lg },
  sectionTitle: { fontSize: typography.size.lg, fontWeight: '600', color: colors.text, marginBottom: spacing.sm },
  sectionBody: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    padding: spacing.base,
  },
});

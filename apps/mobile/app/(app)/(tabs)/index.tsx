import { useMemo } from 'react';
import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, useNavigation, type Href } from 'expo-router';
import { DrawerActions } from '@react-navigation/native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/authStore';
import { useDashboard, type DashboardSummary } from '@/hooks/use-dashboard';
import { hasPermission } from '@/lib/permissions';
import { Card, EmptyState, IconCircle, KpiTile, ListRow, Screen, type Tone } from '@/components/ui';
import { ColumnChart, DonutChart, HBarChart } from '@/components/charts';
import { formatCurrency, formatDate } from '@/lib/format';
import { StatusBadge } from '@/components/StatusBadge';
import { haptics } from '@/lib/haptics';
import { colors, radius, spacing, typography } from '@/theme';

type QuickAction = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
  route: Href;
  permission: string;
};

const QUICK_ACTIONS: QuickAction[] = [
  { label: 'New issue', icon: 'exit-outline', tone: 'warning', route: '/goods-issues/new', permission: 'goods_issue:create' },
  { label: 'Receive', icon: 'enter-outline', tone: 'success', route: '/goods-receipts/new', permission: 'goods_receipt:create' },
  { label: 'Stock count', icon: 'clipboard-outline', tone: 'info', route: '/stock-count', permission: 'shop:read' },
  { label: 'Transfer', icon: 'swap-horizontal-outline', tone: 'primary', route: '/stock-transfers/new', permission: 'stock_transfer:create' },
];

/** Whole rupees with Indian grouping, for compact chart labels. */
const rupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;

export default function HomeScreen() {
  const user = useAuthStore((s) => s.user);
  const navigation = useNavigation();
  const insets = useSafeAreaInsets();
  const query = useDashboard();
  const canViewReports = hasPermission(user, 'report:view');
  const data = query.data;
  const actions = QUICK_ACTIONS.filter((a) => hasPermission(user, a.permission));
  const firstName = user?.name?.split(' ')[0] ?? 'there';
  const activity = useMemo(() => recentActivity(data), [data]);

  return (
    <Screen style={styles.screen}>
      <ScrollView
        contentContainerStyle={[styles.content, { paddingTop: insets.top + spacing.base }]}
        refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={query.onRefresh} tintColor={colors.primary} />}
      >
        {/* Greeting with the menu behind the avatar, as in the references. */}
        <View style={styles.header}>
          <View style={styles.headerText}>
            <Text style={styles.hello}>Hello,</Text>
            <Text style={styles.name} numberOfLines={1}>
              {firstName}
            </Text>
            <Text style={styles.subtitle}>Here is your stock today.</Text>
          </View>
          <Pressable
            onPress={() => navigation.dispatch(DrawerActions.openDrawer())}
            style={({ pressed }) => [styles.avatarButton, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityLabel="Open navigation menu"
          >
            <View style={styles.avatar}>
              <Text style={styles.avatarText}>{firstName.charAt(0).toUpperCase()}</Text>
            </View>
            <Ionicons name="grid-outline" size={16} color={colors.text} />
          </Pressable>
        </View>

        <Pressable
          onPress={() => router.push('/search' as Href)}
          style={({ pressed }) => [styles.search, pressed && styles.searchPressed]}
          accessibilityRole="search"
          accessibilityLabel="Search products, customers and suppliers"
        >
          <Text style={styles.searchText}>Search products, customers…</Text>
          <Ionicons name="search" size={18} color={colors.muted} />
        </Pressable>

        {canViewReports && data ? (
          <View style={styles.hero}>
            <View style={styles.heroTop}>
              <View style={styles.heroChip}>
                <View style={styles.heroDot} />
                <Text style={styles.heroChipText}>Overview</Text>
              </View>
              <Text style={styles.heroDate}>{formatDate(new Date().toISOString())}</Text>
            </View>
            <Text style={styles.heroHeadline}>
              {'Stock worth '}
              <Text style={styles.heroHighlight}>{formatCurrency(data.totalStockValue)}</Text>
              {` across ${data.totalProducts} products`}
            </Text>
            <Link href="/reports" asChild>
              <Pressable hitSlop={8} accessibilityRole="link" style={styles.heroLink}>
                <Text style={styles.heroLinkText}>See reports</Text>
                <Ionicons name="chevron-forward" size={14} color="#FFFFFF" />
              </Pressable>
            </Link>
          </View>
        ) : null}

        {canViewReports && data && data.monthlyMovement.length > 0 ? (
          <View style={styles.grid}>
            <TrendCard
              label="Goods issued"
              icon="exit-outline"
              tone="warning"
              months={data.monthlyMovement.map((m) => m.issues)}
              onPress={() => router.push('/goods-issues' as Href)}
            />
            <TrendCard
              label="Goods received"
              icon="enter-outline"
              tone="success"
              months={data.monthlyMovement.map((m) => m.receipts)}
              onPress={() => router.push('/goods-receipts' as Href)}
            />
          </View>
        ) : null}

        {actions.length > 0 ? (
          <View style={styles.actions}>
            {actions.map((action) => (
              <Pressable
                key={action.label}
                onPress={() => {
                  haptics.tap();
                  router.push(action.route);
                }}
                style={({ pressed }) => [styles.action, pressed && styles.actionPressed]}
                accessibilityRole="button"
                accessibilityLabel={action.label}
              >
                <IconCircle name={action.icon} tone={action.tone} size={44} />
                <Text style={styles.actionLabel} numberOfLines={2}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {!canViewReports ? null : query.isError && !data ? (
          <EmptyState
            icon="cloud-offline-outline"
            title="Dashboard unavailable"
            message="Could not load the figures. Check the connection and try again."
            actionLabel="Try again"
            onAction={() => void query.refetch()}
          />
        ) : query.isLoading || !data ? (
          <EmptyState icon="hourglass-outline" message="Loading dashboard…" />
        ) : (
          <>
            <SectionTitle title="Needs attention" />
            <View style={styles.grid}>
              <KpiTile
                label="Low stock"
                value={data.lowStockCount}
                icon="alert-circle-outline"
                tone={data.lowStockCount > 0 ? 'danger' : 'success'}
                caption={data.lowStockCount > 0 ? 'Below minimum level' : 'All above minimum'}
                onPress={() => router.push('/alerts' as Href)}
              />
              <KpiTile
                label="Orders to receive"
                value={data.pendingPO}
                icon="document-text-outline"
                tone={data.pendingPO > 0 ? 'warning' : 'success'}
                caption={data.pendingPO > 0 ? 'Confirmed purchase orders' : 'Nothing waiting'}
                onPress={() => router.push('/purchase-orders' as Href)}
              />
            </View>
            <View style={styles.grid}>
              <KpiTile
                label="Draft receipts"
                value={data.pendingGR}
                icon="enter-outline"
                tone={data.pendingGR > 0 ? 'info' : 'success'}
                caption={data.pendingGR > 0 ? 'Waiting to be posted' : 'All posted'}
                onPress={() => router.push('/goods-receipts' as Href)}
              />
              <KpiTile
                label="Sales orders"
                value={data.pendingSO}
                icon="cart-outline"
                tone={data.pendingSO > 0 ? 'primary' : 'success'}
                caption={data.pendingSO > 0 ? 'Open orders' : 'None open'}
                onPress={() => router.push('/sales-orders' as Href)}
              />
            </View>

            {data.categoryBreakdown.length > 0 ? (
              <Card style={styles.chartCard}>
                <CardTitle title="Products by category" subtitle="How your catalogue is spread" />
                <DonutChart
                  segments={data.categoryBreakdown.map((c) => ({ label: c.category, value: c.count }))}
                  centerLabel="Products"
                  centerValue={String(data.totalProducts)}
                />
              </Card>
            ) : null}

            {data.topProducts.length > 0 ? (
              <Card style={styles.chartCard}>
                <CardTitle title="Top stock value" subtitle="Where most of your money sits" />
                <HBarChart
                  items={data.topProducts.slice(0, 5).map((p) => ({
                    label: p.productCode,
                    sublabel: `${p.currentStock} in stock`,
                    value: p.stockValue,
                  }))}
                  format={rupees}
                />
              </Card>
            ) : null}

            {data.monthlyMovement.length > 0 ? (
              <Card style={styles.chartCard}>
                <CardTitle title="Stock movement" subtitle="Documents posted per month" />
                <ColumnChart
                  periods={data.monthlyMovement.map((m) => m.month.slice(0, 3))}
                  series={[
                    { label: 'Receipts', color: colors.chart1, values: data.monthlyMovement.map((m) => m.receipts) },
                    { label: 'Issues', color: colors.chart3, values: data.monthlyMovement.map((m) => m.issues) },
                  ]}
                />
              </Card>
            ) : null}

            <SectionTitle title="Recent activity" />
            {activity.length === 0 ? (
              <Card>
                <Text style={styles.muted}>No receipts or issues yet.</Text>
              </Card>
            ) : (
              <View style={styles.listCard}>
                {activity.map((a) => (
                  <Link key={a.key} href={a.href as Href} asChild>
                    <ListRow
                      left={<IconCircle name={a.icon} tone={a.tone} size={40} />}
                      title={a.title}
                      subtitle={a.subtitle}
                      right={<StatusBadge status={a.status} />}
                    />
                  </Link>
                ))}
              </View>
            )}
          </>
        )}
      </ScrollView>
      {/* Solid strip behind the status bar so scrolled content never collides with the clock. */}
      <View pointerEvents="none" style={[styles.statusShade, { height: insets.top }]} />
    </Screen>
  );
}

/** This month's count with the change from last month. */
function TrendCard({
  label,
  icon,
  tone,
  months,
  onPress,
}: {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
  months: number[];
  onPress: () => void;
}) {
  const current = months[months.length - 1] ?? 0;
  const previous = months[months.length - 2] ?? 0;
  const change = previous > 0 ? Math.round(((current - previous) / previous) * 100) : null;
  const up = change == null ? current > 0 : change >= 0;
  const trendText =
    change == null ? (current > 0 ? 'New this month' : 'None yet this month') : `${change >= 0 ? '+' : ''}${change}% from last month`;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.trendCard, pressed && styles.actionPressed]}
      accessibilityRole="button"
      accessibilityLabel={`${label} this month: ${current}. ${trendText}`}
    >
      <View style={styles.trendHeader}>
        <IconCircle name={icon} tone={tone} size={30} />
        <Text style={styles.trendLabel} numberOfLines={1}>
          {label}
        </Text>
      </View>
      <Text style={styles.trendValue}>{current}</Text>
      <View style={styles.trendRow}>
        <Ionicons
          name={up ? 'trending-up' : 'trending-down'}
          size={14}
          color={current === 0 && change == null ? colors.muted : up ? colors.success : colors.danger}
        />
        <Text style={styles.trendText} numberOfLines={1}>
          {trendText}
        </Text>
      </View>
    </Pressable>
  );
}

function CardTitle({ title, subtitle }: { title: string; subtitle?: string }) {
  return (
    <View style={styles.cardTitleWrap}>
      <Text style={styles.cardTitle} accessibilityRole="header">
        {title}
      </Text>
      {subtitle ? <Text style={styles.cardSubtitle}>{subtitle}</Text> : null}
    </View>
  );
}

function SectionTitle({ title }: { title: string }) {
  return (
    <Text style={styles.sectionTitle} accessibilityRole="header">
      {title}
    </Text>
  );
}

type Activity = {
  key: string;
  href: string;
  title: string;
  subtitle: string;
  status: string;
  icon: keyof typeof Ionicons.glyphMap;
  tone: Tone;
  date: string;
};

/** Latest receipts and issues together, newest first. */
function recentActivity(data?: DashboardSummary): Activity[] {
  if (!data) return [];
  const issues: Activity[] = data.recentGoodsIssues.map((gi) => ({
    key: `gi-${gi.id}`,
    href: `/goods-issues/${gi.id}`,
    title: gi.giNumber,
    subtitle: ['Issue', formatDate(gi.giDate), gi.issueReason].filter(Boolean).join(' · '),
    status: gi.status,
    icon: 'exit-outline',
    tone: 'warning',
    date: `${gi.giDate}|${gi.giNumber}`,
  }));
  const receipts: Activity[] = data.recentGoodsReceipts.map((gr) => ({
    key: `gr-${gr.id}`,
    href: `/goods-receipts/${gr.id}`,
    title: gr.grNumber,
    subtitle: ['Receipt', formatDate(gr.grDate), gr.supplier].filter(Boolean).join(' · '),
    status: gr.status,
    icon: 'enter-outline',
    tone: 'success',
    date: `${gr.grDate}|${gr.grNumber}`,
  }));
  return [...issues, ...receipts].sort((a, b) => b.date.localeCompare(a.date)).slice(0, 6);
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  statusShade: { position: 'absolute', top: 0, left: 0, right: 0, backgroundColor: colors.bg },
  content: { paddingHorizontal: spacing.base, paddingBottom: spacing['2xl'] },
  pressed: { opacity: 0.8 },
  header: { flexDirection: 'row', alignItems: 'flex-start', marginBottom: spacing.base },
  headerText: { flex: 1 },
  hello: { fontSize: typography.size['2xl'], fontWeight: '600', color: colors.text },
  name: { fontSize: typography.size['3xl'], fontWeight: '800', color: colors.text, letterSpacing: -0.5, marginTop: -2 },
  subtitle: { fontSize: 14, color: colors.muted, marginTop: 2 },
  avatarButton: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    padding: 4,
    paddingRight: 10,
    borderRadius: radius.full,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  avatar: {
    width: 40,
    height: 40,
    borderRadius: 20,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarText: { fontSize: 17, fontWeight: '700', color: colors.primaryText },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    minHeight: 50,
    borderRadius: radius.full,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.lg,
    marginBottom: spacing.base,
  },
  searchPressed: { backgroundColor: colors.pressed },
  searchText: { flex: 1, fontSize: 15, color: colors.muted },
  hero: { backgroundColor: colors.hero, borderRadius: radius.xl, padding: spacing.lg, marginBottom: spacing.md },
  heroTop: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between' },
  heroChip: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    paddingHorizontal: 10,
    paddingVertical: 4,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.12)',
  },
  heroDot: { width: 8, height: 8, borderRadius: 4, backgroundColor: colors.accent },
  heroChipText: { color: '#FFFFFF', fontSize: 12, fontWeight: '600' },
  heroDate: { color: 'rgba(255,255,255,0.7)', fontSize: 12 },
  heroHeadline: { color: '#FFFFFF', fontSize: 22, fontWeight: '700', lineHeight: 30, marginTop: spacing.md },
  heroHighlight: { color: colors.accent },
  heroLink: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: spacing.md, alignSelf: 'flex-start', minHeight: 32 },
  heroLinkText: { color: '#FFFFFF', fontSize: 13, fontWeight: '600' },
  grid: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md },
  trendCard: {
    flex: 1,
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: 1,
    borderColor: colors.border,
    padding: 14,
  },
  trendHeader: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  trendLabel: { flex: 1, fontSize: 13, fontWeight: '500', color: colors.muted },
  trendValue: { fontSize: 30, fontWeight: '800', color: colors.text, marginTop: 10, letterSpacing: -0.5 },
  trendRow: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2 },
  trendText: { flex: 1, fontSize: 12, color: colors.muted },
  actions: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.xs },
  action: {
    flex: 1,
    alignItems: 'center',
    gap: spacing.sm,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: 1,
    borderColor: colors.border,
  },
  actionPressed: { backgroundColor: colors.pressed, transform: [{ scale: 0.97 }] },
  actionLabel: { fontSize: 12, fontWeight: '600', color: colors.text, textAlign: 'center', paddingHorizontal: 2 },
  sectionTitle: { fontSize: 18, fontWeight: '700', color: colors.text, marginTop: spacing.lg, marginBottom: spacing.sm },
  chartCard: { padding: spacing.lg },
  cardTitleWrap: { marginBottom: spacing.base },
  cardTitle: { fontSize: 16, fontWeight: '700', color: colors.text },
  cardSubtitle: { fontSize: 13, color: colors.muted, marginTop: 2 },
  listCard: { borderRadius: radius.lg, overflow: 'hidden', borderWidth: 1, borderColor: colors.border },
  muted: { fontSize: 14, color: colors.muted },
});

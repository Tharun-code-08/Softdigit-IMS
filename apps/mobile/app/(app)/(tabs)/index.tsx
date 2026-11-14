import { Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { useAuthStore } from '@/store/authStore';
import { useDashboard, type DashboardSummary } from '@/hooks/use-dashboard';
import { hasPermission } from '@/lib/permissions';
import { PermissionGate } from '@/components/PermissionGate';
import { Badge, Card, EmptyState, IconCircle, KpiTile, ListRow, Screen, type Tone } from '@/components/ui';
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

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

export default function HomeScreen() {
  const user = useAuthStore((s) => s.user);
  const query = useDashboard();
  const canViewReports = hasPermission(user, 'report:view');
  const data = query.data;
  const actions = QUICK_ACTIONS.filter((a) => hasPermission(user, a.permission));
  const firstName = user?.name?.split(' ')[0] ?? 'there';

  return (
    <Screen style={styles.screen}>
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={query.isFetching} onRefresh={query.onRefresh} tintColor={colors.primary} />}
      >
        {/* Brand header with the headline number. */}
        <View style={styles.hero}>
          <Text style={styles.heroGreeting}>{`${greeting()}, ${firstName}`}</Text>
          <View style={styles.heroShopRow}>
            <Ionicons name="business-outline" size={14} color={colors.onPrimary} style={styles.heroDim} />
            <Text style={[styles.heroMeta, styles.heroDim]}>{user?.shop?.shopName ?? 'Warehouse'}</Text>
          </View>
          {canViewReports && data ? (
            <>
              <Text style={[styles.heroLabel, styles.heroDim]}>Stock value</Text>
              <Text style={styles.heroValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
                {formatCurrency(data.totalStockValue)}
              </Text>
              <Text style={[styles.heroMeta, styles.heroDim]}>
                {`${data.totalProducts} products · ${data.totalWarehouses} warehouse${data.totalWarehouses === 1 ? '' : 's'}`}
                {query.lastUpdated ? ` · updated ${formatTimeAgo(query.lastUpdated)}` : ''}
              </Text>
            </>
          ) : null}
          {query.isDirty ? (
            <Pressable onPress={() => void query.onRefresh()} style={styles.heroPill} accessibilityRole="button">
              <Ionicons name="refresh" size={14} color={colors.onPrimary} />
              <Text style={styles.heroPillText}>New activity — tap to refresh</Text>
            </Pressable>
          ) : null}
        </View>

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

            {data.monthlyMovement.length > 0 ? <MovementChart months={data.monthlyMovement} /> : null}

            <SectionTitle title="Low stock" action={data.lowStockProducts.length > 0 ? { label: 'See all', href: '/alerts' } : undefined} />
            {data.lowStockProducts.length === 0 ? (
              <Card style={styles.okCard}>
                <IconCircle name="checkmark-circle-outline" tone="success" size={36} />
                <Text style={styles.okText}>Every product is above its minimum level.</Text>
              </Card>
            ) : (
              <View style={styles.listCard}>
                {data.lowStockProducts.slice(0, 5).map((p) => (
                  <Link key={p.id} href={`/products/${p.id}`} asChild>
                    <ListRow
                      left={<IconCircle name="cube-outline" tone="danger" size={36} />}
                      title={p.productCode}
                      subtitle={p.description}
                      right={<Badge label={stockLabel(p)} tone="danger" />}
                    />
                  </Link>
                ))}
              </View>
            )}

            <PermissionGate permission="goods_issue:read">
              <SectionTitle title="Recent goods issues" action={{ label: 'See all', href: '/goods-issues' }} />
              {data.recentGoodsIssues.length === 0 ? (
                <Card>
                  <Text style={styles.okText}>No goods issues yet.</Text>
                </Card>
              ) : (
                <View style={styles.listCard}>
                  {/* Newest first; the API returns them oldest first. */}
                  {[...data.recentGoodsIssues]
                    .sort((a, b) => b.giNumber.localeCompare(a.giNumber))
                    .slice(0, 5)
                    .map((gi) => (
                      <Link key={gi.id} href={`/goods-issues/${gi.id}`} asChild>
                        <ListRow
                          left={<IconCircle name="exit-outline" tone="warning" size={36} />}
                          title={gi.giNumber}
                          subtitle={[formatDate(gi.giDate), gi.issueReason ?? gi.shop?.shopName].filter(Boolean).join(' · ')}
                          right={<StatusBadge status={gi.status} />}
                        />
                      </Link>
                    ))}
                </View>
              )}
            </PermissionGate>
          </>
        )}
      </ScrollView>
    </Screen>
  );
}

function stockLabel(p: DashboardSummary['lowStockProducts'][number]): string {
  const current = p.currentStock ?? 0;
  return p.minStockLevel != null ? `${current} / min ${p.minStockLevel}` : `${current} left`;
}

function SectionTitle({ title, action }: { title: string; action?: { label: string; href: string } }) {
  return (
    <View style={styles.sectionRow}>
      <Text style={styles.sectionTitle} accessibilityRole="header">
        {title}
      </Text>
      {action ? (
        <Link href={action.href as Href} asChild>
          <Pressable hitSlop={8} accessibilityRole="link">
            <Text style={styles.sectionAction}>{action.label}</Text>
          </Pressable>
        </Link>
      ) : null}
    </View>
  );
}

/** Six months of receipts vs issues as paired bars (no chart library needed). */
function MovementChart({ months }: { months: DashboardSummary['monthlyMovement'] }) {
  const max = Math.max(1, ...months.flatMap((m) => [m.receipts, m.issues]));
  const total = months.reduce((sum, m) => sum + m.receipts + m.issues, 0);
  return (
    <Card style={styles.chartCard}>
      <View style={styles.chartHeader}>
        <Text style={styles.chartTitle}>Stock movement</Text>
        <View style={styles.legend}>
          <View style={[styles.legendDot, { backgroundColor: colors.success }]} />
          <Text style={styles.legendText}>Receipts</Text>
          <View style={[styles.legendDot, { backgroundColor: colors.warning }]} />
          <Text style={styles.legendText}>Issues</Text>
        </View>
      </View>
      <View
        style={styles.chart}
        accessible
        accessibilityLabel={`Stock movement, last ${months.length} months: ${months
          .map((m) => `${m.month}, ${m.receipts} receipts and ${m.issues} issues`)
          .join('; ')}`}
      >
        {months.map((m) => (
          <View key={m.month} style={styles.chartColumn}>
            <View style={styles.chartBars}>
              <View style={[styles.bar, { height: barHeight(m.receipts, max), backgroundColor: colors.success }]} />
              <View style={[styles.bar, { height: barHeight(m.issues, max), backgroundColor: colors.warning }]} />
            </View>
            <Text style={styles.chartLabel}>{m.month.slice(0, 3)}</Text>
          </View>
        ))}
      </View>
      {total === 0 ? <Text style={styles.chartEmpty}>No receipts or issues in the last six months.</Text> : null}
    </Card>
  );
}

/** Bar height as a percentage; zero draws nothing, any value stays visible. */
function barHeight(value: number, max: number): `${number}%` | 0 {
  return value > 0 ? `${Math.max(4, (value / max) * 100)}%` : 0;
}

function formatTimeAgo(timestamp: number): string {
  const seconds = Math.floor((Date.now() - timestamp) / 1000);
  const minutes = Math.floor(seconds / 60);
  const hours = Math.floor(minutes / 60);
  if (seconds < 60) return 'just now';
  if (minutes < 60) return `${minutes}m ago`;
  if (hours < 24) return `${hours}h ago`;
  return `${Math.floor(hours / 24)}d ago`;
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  content: { padding: spacing.base, paddingBottom: spacing['2xl'] },
  hero: {
    backgroundColor: colors.primary,
    borderRadius: radius.xl,
    padding: spacing.lg,
    marginBottom: spacing.base,
  },
  heroGreeting: { color: colors.onPrimary, fontSize: typography.size.xl, fontWeight: '700' },
  heroShopRow: { flexDirection: 'row', alignItems: 'center', gap: 6, marginTop: spacing.xs },
  heroDim: { opacity: 0.8 },
  heroLabel: { color: colors.onPrimary, fontSize: 13, fontWeight: '500', marginTop: spacing.lg },
  heroValue: { color: colors.onPrimary, fontSize: 34, fontWeight: '800', letterSpacing: -0.5, marginTop: 2 },
  heroMeta: { color: colors.onPrimary, fontSize: 13, marginTop: 2 },
  heroPill: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: 6,
    alignSelf: 'flex-start',
    marginTop: spacing.md,
    paddingHorizontal: spacing.md,
    paddingVertical: 6,
    borderRadius: radius.full,
    backgroundColor: 'rgba(255,255,255,0.18)',
  },
  heroPillText: { color: colors.onPrimary, fontSize: 13, fontWeight: '600' },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
    marginBottom: spacing.sm,
  },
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
  grid: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.md },
  sectionRow: {
    flexDirection: 'row',
    alignItems: 'center',
    justifyContent: 'space-between',
    marginTop: spacing.lg,
    marginBottom: spacing.sm,
  },
  sectionTitle: { fontSize: 17, fontWeight: '700', color: colors.text },
  sectionAction: { fontSize: 14, fontWeight: '600', color: colors.primaryText },
  listCard: {
    borderRadius: radius.lg,
    overflow: 'hidden',
    borderWidth: 1,
    borderColor: colors.border,
  },
  okCard: { flexDirection: 'row', alignItems: 'center', gap: spacing.md },
  okText: { flex: 1, fontSize: 14, color: colors.muted },
  chartCard: { marginTop: spacing.xs },
  chartHeader: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.md },
  chartTitle: { fontSize: 15, fontWeight: '600', color: colors.text },
  legend: { flexDirection: 'row', alignItems: 'center', gap: 6 },
  legendDot: { width: 8, height: 8, borderRadius: 4, marginLeft: 6 },
  legendText: { fontSize: 12, color: colors.muted },
  chart: { flexDirection: 'row', alignItems: 'flex-end', height: 120, gap: spacing.sm },
  chartColumn: { flex: 1, alignItems: 'center', height: '100%' },
  chartBars: {
    flex: 1,
    flexDirection: 'row',
    alignItems: 'flex-end',
    gap: 3,
    width: '100%',
    justifyContent: 'center',
    // Baseline, so empty months read as zero rather than missing.
    borderBottomWidth: 1,
    borderBottomColor: colors.border,
  },
  bar: { width: 9, borderRadius: 3 },
  chartLabel: { fontSize: 11, color: colors.muted, marginTop: 6 },
  chartEmpty: { fontSize: 12, color: colors.muted, textAlign: 'center', marginTop: spacing.sm },
});

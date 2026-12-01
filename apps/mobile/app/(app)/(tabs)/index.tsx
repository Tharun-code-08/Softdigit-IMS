import { useMemo, useState } from 'react';
import { Linking, Pressable, RefreshControl, ScrollView, StyleSheet, Text, View } from 'react-native';
import { Link, router, type Href } from 'expo-router';
import { Ionicons } from '@expo/vector-icons';
import { getWebOrigin } from '@/api/client';
import { useAuthStore } from '@/store/authStore';
import { useDashboard } from '@/hooks/use-dashboard';
import { useShops } from '@/hooks/use-shops';
import { hasPermission } from '@/lib/permissions';
import { AppBar } from '@/components/AppBar';
import { ListGroup } from '@/components/ListGroup';
import { SelectSheet } from '@/components/SelectSheet';
import { Badge, Button, IconCircle, ListRow, Screen, type Tone } from '@/components/ui';
import { ErrorState } from '@/components/ErrorState';
import { ColumnChart, DonutChart, HBarChart } from '@/components/charts';
import { StatusBadge } from '@/components/StatusBadge';
import { recentActivity } from '@/lib/activity';
import { haptics } from '@/lib/haptics';
import { colors, radius, spacing, typography } from '@/theme';

type QuickAction = {
  label: string;
  icon: keyof typeof Ionicons.glyphMap;
  route: Href;
  permission: string;
};

const QUICK_ACTIONS: QuickAction[] = [
  { label: 'New issue', icon: 'exit-outline', route: '/goods-issues/new', permission: 'goods_issue:create' },
  { label: 'Receive', icon: 'enter-outline', route: '/goods-receipts/new', permission: 'goods_receipt:create' },
  { label: 'Stock count', icon: 'clipboard-outline', route: '/stock-count', permission: 'shop:read' },
  { label: 'Transfer', icon: 'swap-horizontal-outline', route: '/stock-transfers/new', permission: 'stock_transfer:create' },
];

type Attention = { key: string; icon: keyof typeof Ionicons.glyphMap; tone: Tone; title: string; detail: string; badge: string; route: Href };

function greeting(now = new Date()): string {
  const h = now.getHours();
  return h < 12 ? 'Good morning' : h < 17 ? 'Good afternoon' : 'Good evening';
}

/** Whole rupees with Indian grouping, for compact figures. */
const rupees = (v: number) => `₹${Math.round(v).toLocaleString('en-IN')}`;
const plural = (n: number, one: string, many = `${one}s`) => `${n} ${n === 1 ? one : many}`;

export default function HomeScreen() {
  const user = useAuthStore((s) => s.user);
  const [shopId, setShopId] = useState('');
  const [pickerOpen, setPickerOpen] = useState(false);
  const shops = useShops();
  const query = useDashboard(shopId);
  const canViewReports = hasPermission(user, 'report:view');
  const data = query.data;
  const actions = QUICK_ACTIONS.filter((a) => hasPermission(user, a.permission));
  const activity = useMemo(() => recentActivity(data, 5), [data]);
  const activeShops = (shops.data ?? []).filter((s) => s.isActive);
  const shopLabel = shopId ? activeShops.find((s) => s.id === shopId)?.shopName ?? 'Warehouse' : 'All warehouses';

  // Only what actually needs action; zero counts are not shown.
  const attention: Attention[] = data
    ? ([
        data.lowStockCount > 0 && {
          key: 'low',
          icon: 'alert-circle-outline',
          tone: 'danger',
          title: 'Low stock',
          detail: `${plural(data.lowStockCount, 'product')} below minimum stock`,
          badge: plural(data.lowStockCount, 'item'),
          route: '/alerts',
        },
        data.pendingPO > 0 && {
          key: 'po',
          icon: 'document-text-outline',
          tone: 'warning',
          title: 'Orders to receive',
          detail: `${plural(data.pendingPO, 'confirmed purchase order')}`,
          badge: plural(data.pendingPO, 'order'),
          route: '/purchase-orders',
        },
        data.pendingGR > 0 && {
          key: 'gr',
          icon: 'enter-outline',
          tone: 'info',
          title: 'Draft receipts',
          detail: `${plural(data.pendingGR, 'receipt')} waiting to be posted`,
          badge: plural(data.pendingGR, 'draft'),
          route: '/goods-receipts',
        },
        data.pendingSO > 0 && {
          key: 'so',
          icon: 'cart-outline',
          tone: 'primary',
          title: 'Open sales orders',
          detail: `${plural(data.pendingSO, 'order')} to fulfil`,
          badge: plural(data.pendingSO, 'order'),
          route: '/sales-orders',
        },
      ].filter(Boolean) as Attention[])
    : [];

  const months = data?.monthlyMovement ?? [];
  const issuedNow = months[months.length - 1]?.issues ?? 0;
  const receivedNow = months[months.length - 1]?.receipts ?? 0;

  return (
    <Screen style={styles.screen}>
      <AppBar
        title={greeting()}
        subtitle={
          <Pressable
            onPress={() => setPickerOpen(true)}
            hitSlop={8}
            style={styles.shopPicker}
            accessibilityRole="button"
            accessibilityLabel={`Showing ${shopLabel}. Change warehouse`}
          >
            <Ionicons name="storefront-outline" size={14} color={colors.muted} />
            <Text style={styles.shopPickerText} numberOfLines={1}>
              {shopLabel}
            </Text>
            <Ionicons name="chevron-down" size={14} color={colors.muted} />
          </Pressable>
        }
      />
      <ScrollView
        contentContainerStyle={styles.content}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.onRefresh()} tintColor={colors.primary} />}
      >
        <Pressable
          onPress={() => router.push('/search' as Href)}
          style={({ pressed }) => [styles.search, pressed && styles.searchPressed]}
          accessibilityRole="search"
          accessibilityLabel="Search products, customers, suppliers and documents"
        >
          <Ionicons name="search" size={18} color={colors.muted} />
          <Text style={styles.searchText}>Search products, customers, suppliers…</Text>
        </Pressable>

        {canViewReports ? (
          query.isError && !data ? (
            <ErrorState message="Could not load the dashboard." onRetry={() => void query.refetch()} />
          ) : !data ? (
            <View style={styles.kpiGrid}>
              {[0, 1, 2, 3].map((i) => (
                <View key={i} style={[styles.kpi, styles.kpiSkeleton]} />
              ))}
            </View>
          ) : (
            <View style={styles.kpiGrid}>
              <Kpi label="Stock value" value={rupees(data.totalStockValue)} hint={shopLabel} />
              <Kpi label="Products" value={String(data.totalProducts)} hint={plural(data.totalWarehouses, 'storage location')} />
              <Kpi label="Goods issued" value={String(issuedNow)} hint={trend(months.map((m) => m.issues))} onPress={() => router.push('/goods-issues' as Href)} />
              <Kpi label="Goods received" value={String(receivedNow)} hint={trend(months.map((m) => m.receipts))} onPress={() => router.push('/goods-receipts' as Href)} />
            </View>
          )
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
                <Ionicons name={action.icon} size={22} color={colors.primaryText} />
                <Text style={styles.actionLabel} numberOfLines={2}>
                  {action.label}
                </Text>
              </Pressable>
            ))}
          </View>
        ) : null}

        {data && data.totalProducts === 0 ? (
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
              subtitle="Record deliveries from suppliers with a goods receipt."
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
                    onPress={() => router.push(a.route)}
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

            {data.topProducts.length > 0 ? (
              <Section title="Top stock value">
                <HBarChart
                  items={data.topProducts.slice(0, 5).map((p) => ({
                    label: p.productCode,
                    sublabel: `${p.currentStock} in stock`,
                    value: p.stockValue,
                  }))}
                  format={rupees}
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
                action={<Button label="View all" variant="ghost" size="sm" fullWidth={false} onPress={() => router.push('/transactions' as Href)} />}
              >
                {activity.map((a) => (
                  <Link key={a.key} href={a.href as Href} asChild>
                    <ListRow
                      left={<IconCircle name={a.icon} tone="default" size={36} />}
                      title={a.title}
                      subtitle={a.subtitle}
                      right={<StatusBadge status={a.status} />}
                    />
                  </Link>
                ))}
              </ListGroup>
            ) : null}
          </>
        ) : null}
      </ScrollView>

      <SelectSheet
        visible={pickerOpen}
        title="Show figures for"
        value={shopId}
        options={[
          { value: '', label: 'All warehouses' },
          ...activeShops.map((s) => ({ value: s.id, label: s.shopName, description: s.shopNumber })),
        ]}
        onSelect={setShopId}
        onClose={() => setPickerOpen(false)}
      />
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
      <Text style={styles.kpiLabel} numberOfLines={1}>
        {label}
      </Text>
      <Text style={styles.kpiValue} numberOfLines={1} adjustsFontSizeToFit minimumFontScale={0.6}>
        {value}
      </Text>
      {hint ? (
        <Text style={styles.kpiHint} numberOfLines={1}>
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
  content: { padding: spacing.base, paddingBottom: spacing['2xl'] },
  shopPicker: { flexDirection: 'row', alignItems: 'center', gap: 4, marginTop: 2, alignSelf: 'flex-start', minHeight: 24 },
  shopPickerText: { fontSize: typography.size.sm, color: colors.muted, fontWeight: '500', maxWidth: 200 },
  search: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    minHeight: 44,
    borderRadius: radius.md,
    borderWidth: 1,
    borderColor: colors.border,
    backgroundColor: colors.card,
    paddingHorizontal: spacing.md,
    marginBottom: spacing.base,
  },
  searchPressed: { backgroundColor: colors.pressed },
  searchText: { flex: 1, fontSize: typography.size.base, color: colors.muted },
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
  actions: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.lg },
  action: {
    flex: 1,
    alignItems: 'center',
    gap: 6,
    paddingVertical: spacing.md,
    borderRadius: radius.lg,
    backgroundColor: colors.card,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
  },
  actionPressed: { backgroundColor: colors.pressed },
  actionLabel: { fontSize: typography.size.xs, fontWeight: '600', color: colors.text, textAlign: 'center', paddingHorizontal: 2 },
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

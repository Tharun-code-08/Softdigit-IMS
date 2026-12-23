import { formatRegionalDate } from '@/lib/format-money';
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
} from 'recharts';
import {
  Package,
  ArrowRightLeft,
  Plus,
  ClipboardList,
  BarChart3,
  ShoppingCart,
  Truck,
  ReceiptText,
} from '@/components/ui/icons';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Button } from '@/components/ui/button';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { OnboardingBanner } from '@/features/onboarding/OnboardingBanner';
import { StatusBadge } from '@/components/shared/status-badge';
import { usePrefersReducedMotion } from '@/hooks/use-prefers-reduced-motion';
import { useIsPhoneScreen } from '@/hooks/use-is-phone-screen';
import { useDashboard, type DashboardViewData } from '@/hooks/use-dashboard';
import { useDashboardLayout } from '@/hooks/use-dashboard-layout';
import { EMPTY_DASHBOARD } from '@/lib/dashboard-demo-data';
import {
  DashboardKpiCard,
  DashboardKpiCardSkeleton,
} from '@/components/dashboard/DashboardKpiCard';
import { useModuleUsable } from '@/hooks/use-module-config';
import { DashboardInsightsPanel } from '@/components/dashboard/DashboardInsightsPanel';
import { DashboardQuickActions } from '@/components/dashboard/DashboardQuickActions';
import { CategoryMixCard } from '@/components/dashboard/CategoryMixCard';
import {
  DASHBOARD_PERIODS,
  DASHBOARD_PERIOD_LABELS,
  dashboardPeriodRange,
  periodKpiLabel,
  type DashboardPeriodKey,
} from '@/components/dashboard/dashboard-period';
import { computePeriodTrend } from '@/lib/kpi-trend';
import { useShops } from '@/hooks/use-shops';
import { useAuthStore } from '@/store/authStore';
import { AppLayout } from '@/components/AppLayout';
import { isAdminUser, productListShopId } from '@/lib/shop-scope';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';

const CHART_THEME = {
  tick: '#64748b',
  grid: '#e2e8f0',
  tooltipBg: '#ffffff',
  tooltipBorder: '#e2e8f0',
  tooltipFg: '#0f172a',
  legend: '#475569',
} as const;

/** Legend text in the page's foreground colour; the series colour stays on the swatch (light series fail contrast as text). */
const legendLabel = (value: string) => <span className="text-foreground">{value}</span>;

/** Money in the tenant's accounting currency (the API converts period totals into it). */
function moneyFormatter(currency: string): (value: number) => string {
  let format: Intl.NumberFormat;
  try {
    format = new Intl.NumberFormat('en-IN', { style: 'currency', currency, maximumFractionDigits: 2 });
  } catch {
    format = new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 });
  }
  return (value: number) => format.format(value);
}

const MOVEMENT_LABELS: Record<string, string> = {
  OPENING: 'Opening',
  GOODS_RECEIPT: 'Received',
  GOODS_ISSUE: 'Issued',
  DAMAGE: 'Damaged',
  ADJUSTMENT: 'Adjusted',
  STOCK_TRANSFER_OUT: 'Transfer out',
  STOCK_TRANSFER_IN: 'Transfer in',
  LANDED_COST: 'Landed cost',
  REVALUATION: 'Revalued',
};

function formatQty(value: number): string {
  return value.toLocaleString('en-IN', { maximumFractionDigits: 3 });
}

function TableSkeleton({ rows = 5 }: { rows?: number }) {
  return (
    <div className="space-y-3">
      {Array.from({ length: rows }).map((_, i) => (
        <Skeleton key={i} className="h-10 w-full" />
      ))}
    </div>
  );
}

/** Rows the dashboard lists show; each links to its full page. */
const DASHBOARD_LIST_ROWS = 5;

export function DashboardPage() {
  const navigate = useNavigate();
  const usable = useModuleUsable();
  const user = useAuthStore((s) => s.user);
  const isAdmin = isAdminUser(user);
  const { data: shopList = [] } = useShops();
  const [shopFilter, setShopFilter] = useState<string>('all');
  const [periodKey, setPeriodKey] = useState<DashboardPeriodKey>('today');
  const period = useMemo(() => dashboardPeriodRange(periodKey), [periodKey]);
  const dashboardShopId = productListShopId(user, shopFilter);
  const { data, isLoading, isError, error, refetch, isFetching } = useDashboard(dashboardShopId, period);
  const dashboardLayout = useDashboardLayout();
  const widgetVisible = (id: string) => dashboardLayout.isLoading || dashboardLayout.widgets.length === 0 || dashboardLayout.widgets.some((widget) => widget.id === id);
  const chart = CHART_THEME;
  const reducedMotion = usePrefersReducedMotion();
const isPhoneScreen = useIsPhoneScreen();
  const chartAnimate = !reducedMotion;

  const dashboard = data as DashboardViewData | undefined;

  const money = useMemo(
    () => moneyFormatter(dashboard?.baseCurrency ?? EMPTY_DASHBOARD.baseCurrency),
    [dashboard?.baseCurrency],
  );

  // One strip of four tiles: the selected period's activity.
  const { activityCards } = useMemo(() => {
    const ctx = dashboard?.kpiContext ?? EMPTY_DASHBOARD.kpiContext;
    const periodData = dashboard?.period ?? EMPTY_DASHBOARD.period;
    const transactionTrend = computePeriodTrend(
      dashboard?.recentTransactions ?? 0,
      ctx.transactionsPriorPeriod,
    );
    const salesLabel = periodKpiLabel(periodKey, 'sales');
    const purchasesLabel = periodKpiLabel(periodKey, 'purchases');
    const salesContext = `${periodData.salesCount.toLocaleString('en-IN')} invoice${periodData.salesCount === 1 ? '' : 's'}${
      periodData.salesReturns > 0 ? ` · ${money(periodData.salesReturns)} returned` : ''
    }`;

    // Only tiles whose module this user can actually use.
    const activity = [
      {
        key: 'sales',
        label: salesLabel,
        numericValue: periodData.salesTotal,
        format: money,
        context: salesContext,
        icon: ShoppingCart,
        accent: 'indigo' as const,
        tooltip: 'Billed invoice value (tax included) for the period; returns are credit notes issued in the period.',
        ariaLabel: `${salesLabel}: ${money(periodData.salesTotal)} from ${periodData.salesCount} invoices. View invoices.`,
        path: '/invoices',
        onClick: () => navigate('/invoices'),
      },
      {
        key: 'purchases',
        label: purchasesLabel,
        numericValue: periodData.purchasesTotal,
        format: money,
        context: `${periodData.purchasesCount.toLocaleString('en-IN')} purchase order${periodData.purchasesCount === 1 ? '' : 's'} confirmed`,
        icon: Truck,
        accent: 'sky' as const,
        tooltip: 'Value of confirmed purchase orders dated in the period.',
        ariaLabel: `${purchasesLabel}: ${money(periodData.purchasesTotal)} from ${periodData.purchasesCount} purchase orders. View purchase orders.`,
        path: '/purchase-orders',
        onClick: () => navigate('/purchase-orders'),
      },
      {
        key: 'pending-pos',
        label: 'Pending Purchase Orders',
        numericValue: ctx.pendingPurchaseOrders,
        context: 'Confirmed, not yet fully received',
        icon: ClipboardList,
        accent: 'amber' as const,
        ariaLabel: `Pending Purchase Orders: ${ctx.pendingPurchaseOrders}. View purchase orders.`,
        path: '/purchase-orders',
        onClick: () => navigate('/purchase-orders'),
      },
      {
        key: 'transactions',
        label: 'Recent Transactions',
        numericValue: dashboard?.recentTransactions ?? 0,
        context: 'Posted GR & GI in the last 30 days',
        trend: transactionTrend,
        icon: ArrowRightLeft,
        accent: 'violet' as const,
        ariaLabel: `Recent Transactions: ${dashboard?.recentTransactions ?? 0}. View stock movement history.`,
        path: '/reports?tab=stock-ledger',
        onClick: () => navigate('/reports?tab=stock-ledger'),
      },
    ].filter((card) => usable(card.path));

    return { activityCards: activity };
  }, [dashboard, money, navigate, periodKey, usable]);

  return (
    <AppLayout active="Dashboard">
      <div className="dashboard-normal space-y-6">
        <PageHeader
          title="Dashboard"
          description={`Your inventory, at a glance. Welcome back, ${user?.name ?? 'User'}.`}
        >
          {usable('/reports') && (
            <Button variant="outline" onClick={() => navigate('/reports')}><BarChart3 className="h-4 w-4" /> View reports</Button>
          )}
          {usable('/products') && (
            <Button onClick={() => navigate('/products/new')}><Plus className="h-4 w-4" /> Add product</Button>
          )}
          <Select value={periodKey} onValueChange={(value) => setPeriodKey(value as DashboardPeriodKey)}>
            <SelectTrigger className="h-9 w-full max-md:w-auto max-md:flex-1 max-md:basis-2/5 sm:w-[160px]" aria-label="Sales and purchases period">
              <SelectValue placeholder="Period" />
            </SelectTrigger>
            <SelectContent>
              {DASHBOARD_PERIODS.map((key) => (
                <SelectItem key={key} value={key}>
                  {DASHBOARD_PERIOD_LABELS[key]}
                </SelectItem>
              ))}
            </SelectContent>
          </Select>
          {isAdmin && shopList.length > 0 && (
            <Select value={shopFilter} onValueChange={setShopFilter}>
              <SelectTrigger className="h-9 w-full max-md:w-auto max-md:flex-1 max-md:basis-2/5 sm:w-[200px]" aria-label="Plant">
                <SelectValue placeholder="Plant" />
              </SelectTrigger>
              <SelectContent>
                <SelectItem value="all">All plants</SelectItem>
                {shopList.map((s) => (
                  <SelectItem key={s.id} value={s.id}>
                    {s.shopName}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          )}
        </PageHeader>

        <OnboardingBanner />

        {isError && (
          <div role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 px-4 py-3 text-sm text-destructive">
            Could not load dashboard data.
            {error instanceof Error && error.message ? ` ${error.message}` : ''}
            <Button
              variant="link"
              className="ml-2 h-auto p-0 text-destructive"
              disabled={isFetching}
              onClick={() => refetch()}
            >
              {isFetching ? 'Retrying…' : 'Retry'}
            </Button>
          </div>
        )}

        {!isError && <>
        {/* KPI strip: the selected period's activity. Two columns until the content area is wide enough for four. */}
        {widgetVisible('kpis') && <>
          <div className="metric-strip grid-cols-2! xl:grid-cols-4! max-xl:[&>*:nth-child(2n)]:border-r-0! max-xl:[&>*:nth-child(n+3)]:border-t! max-xl:[&>*:nth-child(n+3)]:border-t-border!" aria-label={`Activity · ${DASHBOARD_PERIOD_LABELS[periodKey]}`}>
            {isLoading
              ? Array.from({ length: 4 }).map((_, i) => <DashboardKpiCardSkeleton key={i} />)
              : activityCards.map((card) => <DashboardKpiCard {...card} key={card.key} />)}
          </div>
        </>}

        <div className="dashboard-workspace"><div className="dashboard-main">

        {/* Charts */}
        <div className="dashboard-charts">
          {widgetVisible('movement') && <Card interactive className="surface-1">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">
                Inventory movement · last 6 months
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <Skeleton className="h-[300px] w-full" />
              ) : !(dashboard?.monthlyMovement ?? []).some((m) => m.receipts > 0 || m.issues > 0) ? (
                <div className="chart-empty"><BarChart3 /><strong>No stock movement yet</strong><span>Record a receipt or issue to start tracking movement.</span><Button variant="outline" size="sm" onClick={() => navigate('/goods-receipts/new')}>Record goods receipt</Button></div>
              ) : (
                <ResponsiveContainer width="100%" height={300}>
                  <BarChart data={dashboard?.monthlyMovement ?? []}>
                    <CartesianGrid strokeDasharray="3 3" stroke={chart.grid} />
                    <XAxis
                      dataKey="month"
                      fontSize={12}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: chart.tick }}
                    />
                    <YAxis
                      width={isPhoneScreen ? 40 : 60}
                      fontSize={12}
                      tickLine={false}
                      axisLine={false}
                      tick={{ fill: chart.tick }}
                    />
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chart.tooltipBg,
                        border: `1px solid ${chart.tooltipBorder}`,
                        borderRadius: 8,
                        color: chart.tooltipFg,
                      }}
                    />
                    <Legend wrapperStyle={{ color: chart.legend }} formatter={legendLabel} />
                    <Bar
                      dataKey="receipts"
                      name="Receipts"
                      fill="#2459a6"
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={chartAnimate}
                      animationDuration={600}
                    />
                    <Bar
                      dataKey="issues"
                      name="Issues"
                      fill="#92b4dd"
                      radius={[4, 4, 0, 0]}
                      isAnimationActive={chartAnimate}
                      animationDuration={600}
                    />
                  </BarChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>}

          {widgetVisible('categories') && <Card interactive className="surface-1">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">Products by Category</CardTitle>
              <p className="text-xs text-muted-foreground font-normal">
                Your catalog mix, grouped by product category.
              </p>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <Skeleton className="h-[180px] w-full" />
              ) : !dashboard?.categoryBreakdown?.length ? (
                <div className="chart-empty"><Package /><strong>Your catalog starts here</strong><span>Add products with categories to see your inventory mix.</span><Button variant="outline" size="sm" onClick={() => navigate('/products/new')}>Add product</Button></div>
              ) : (
                <CategoryMixCard rows={dashboard.categoryBreakdown} animate={chartAnimate} />
              )}
            </CardContent>
          </Card>}
        </div>

        {widgetVisible('attention') && <DashboardInsightsPanel dashboard={dashboard} shopId={dashboardShopId} isLoading={isLoading} />}
        {/* Recent sales and stock movements, from invoices and the stock ledger */}
        <div className="grid gap-4 lg:grid-cols-2">
          {widgetVisible('kpis') && usable('/invoices') && <Card interactive className="surface-1">
            <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">Recent Sales</CardTitle>
              <Button variant="outline" size="sm" className="shrink-0" onClick={() => navigate('/invoices')}>
                View invoices
              </Button>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <TableSkeleton />
              ) : !dashboard?.recentSales?.length ? (
                <div className="flex items-center gap-3 py-4 text-xs text-muted-foreground">
                  <ReceiptText className="h-5 w-5 shrink-0" aria-hidden />
                  <p className="min-w-0 flex-1"><strong className="block font-medium text-foreground">No sales yet</strong>Billed invoices for the selected plant will appear here.</p>
                  {usable('/pos') && (
                    <Button variant="outline" size="sm" className="shrink-0" onClick={() => navigate('/pos')}>Create sale</Button>
                  )}
                </div>
              ) : (
                <>
                <Table aria-label="Recent sales" className="hidden lg:table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Invoice</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Customer</TableHead>
                      <TableHead className="text-right">Amount</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dashboard.recentSales.slice(0, DASHBOARD_LIST_ROWS).map((sale) => (
                      <TableRow
                        key={sale.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => navigate(`/invoices/${sale.id}`)}
                      >
                        <TableCell className="font-medium">{sale.invoiceNumber}</TableCell>
                        <TableCell>{formatRegionalDate(sale.invoiceDate)}</TableCell>
                        <TableCell className="max-w-[160px] truncate">{sale.customer}</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {moneyFormatter(sale.currency)(sale.totalValue)}
                        </TableCell>
                        <TableCell>
                          <StatusBadge status={sale.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {/* Phone view: each sale as a card, no side scrolling. */}
                <ul className="divide-y lg:hidden" data-testid="recent-sales-mobile">
                  {isPhoneScreen && dashboard.recentSales.slice(0, DASHBOARD_LIST_ROWS).map((sale) => (
                    <li
                      key={sale.id}
                      className="cursor-pointer space-y-1 px-1 py-2.5"
                      role="button"
                      tabIndex={0}
                      onClick={() => navigate(`/invoices/${sale.id}`)}
                      onKeyDown={(event) => { if (event.key === 'Enter') navigate(`/invoices/${sale.id}`); }}
                    >
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-foreground">{sale.invoiceNumber}</p>
                        <StatusBadge status={sale.status} />
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{sale.customer || '—'} · {formatRegionalDate(sale.invoiceDate)}</p>
                      <p className="text-sm font-semibold tabular-nums text-foreground">{moneyFormatter(sale.currency)(sale.totalValue)}</p>
                    </li>
                  ))}
                </ul>
                </>
              )}
            </CardContent>
          </Card>}

          {widgetVisible('movement') && <Card interactive className="surface-1">
            <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">Recent Stock Movements</CardTitle>
              {usable('/reports') && (
                <Button variant="outline" size="sm" className="shrink-0" onClick={() => navigate('/reports?tab=stock-ledger')}>
                  Open stock ledger
                </Button>
              )}
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <TableSkeleton />
              ) : !dashboard?.recentStockMovements?.length ? (
                <div className="flex items-center gap-3 py-4 text-xs text-muted-foreground">
                  <ArrowRightLeft className="h-5 w-5 shrink-0" aria-hidden />
                  <p className="min-w-0 flex-1"><strong className="block font-medium text-foreground">No stock movements yet</strong>Receipts, issues, transfers and adjustments will appear here.</p>
                </div>
              ) : (
                <>
                <Table aria-label="Recent stock movements" className="hidden lg:table">
                  <TableHeader>
                    <TableRow>
                      <TableHead>Date</TableHead>
                      <TableHead>Movement</TableHead>
                      <TableHead>Product</TableHead>
                      <TableHead className="text-right">In</TableHead>
                      <TableHead className="text-right">Out</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dashboard.recentStockMovements.slice(0, DASHBOARD_LIST_ROWS).map((move) => (
                      <TableRow key={move.id}>
                        <TableCell>{formatRegionalDate(move.date)}</TableCell>
                        <TableCell>
                          <span className="font-medium">{MOVEMENT_LABELS[move.type] ?? move.type}</span>
                          <span className="block text-xs text-muted-foreground">{move.reference}</span>
                        </TableCell>
                        <TableCell className="max-w-[180px]">
                          <span className="block truncate font-medium">{move.productCode}</span>
                          <span className="block truncate text-xs text-muted-foreground">
                            {move.description}{move.shopName ? ` · ${move.shopName}` : ''}
                          </span>
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{move.inQty ? formatQty(move.inQty) : '—'}</TableCell>
                        <TableCell className="text-right tabular-nums">{move.outQty ? formatQty(move.outQty) : '—'}</TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {/* Phone view: each movement as a card, no side scrolling. */}
                <ul className="divide-y lg:hidden" data-testid="stock-movements-mobile">
                  {isPhoneScreen && dashboard.recentStockMovements.slice(0, DASHBOARD_LIST_ROWS).map((move) => (
                    <li key={move.id} className="space-y-1 px-1 py-2.5">
                      <div className="flex items-center justify-between gap-2">
                        <p className="truncate text-sm font-medium text-foreground">{move.productCode}</p>
                        <span className="shrink-0 text-xs font-semibold tabular-nums text-foreground">
                          {move.inQty ? `+ ${formatQty(move.inQty)}` : move.outQty ? `− ${formatQty(move.outQty)}` : '—'}
                        </span>
                      </div>
                      <p className="truncate text-xs text-muted-foreground">{MOVEMENT_LABELS[move.type] ?? move.type}{move.reference ? ` · ${move.reference}` : ''}</p>
                      <p className="truncate text-xs text-muted-foreground">{move.description}{move.shopName ? ` · ${move.shopName}` : ''} · {formatRegionalDate(move.date)}</p>
                      <span className="sr-only">{move.inQty ? formatQty(move.inQty) : formatQty(move.outQty)}</span>
                    </li>
                  ))}
                </ul>
                </>
              )}
            </CardContent>
          </Card>}
        </div>

        </div>
        <aside className="dashboard-context" aria-label="Workspace shortcuts">
          <section className="context-panel">
            <h2>Keep things moving</h2><p>Your most-used inventory actions, a click away.</p>
            <DashboardQuickActions usable={usable} onNavigate={navigate} />
          </section>
        </aside>
        </div>
        </>}
      </div>
    </AppLayout>
  );
}

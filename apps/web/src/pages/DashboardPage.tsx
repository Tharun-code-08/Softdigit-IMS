import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { api } from '@/api/client';
import {
  BarChart,
  Bar,
  PieChart,
  Pie,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  Legend,
  ResponsiveContainer,
  Cell,
} from 'recharts';
import {
  Package,
  DollarSign,
  AlertTriangle,
  ArrowRightLeft,
  TrendingDown,
  TrendingUp,
  ArrowRight,
  Plus,
  ClipboardList,
  BarChart3,
  Ban,
  ShoppingCart,
  Truck,
  ReceiptText,
} from '@/components/ui/icons';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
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
import { formatRegionalDate } from '@/lib/format-money';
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

const COLORS = ['#153b70', '#2459a6', '#4c83d5', '#92b4dd', '#3e9677', '#d6a23a'];

/** Legend text in the page's foreground colour; the series colour stays on the swatch (light series fail contrast as text). */
const legendLabel = (value: string) => <span className="text-foreground">{value}</span>;

function formatAmount(value: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 2,
  }).format(value);
}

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

type ReorderSuggestion = {
  productId: string;
  shopId: string;
  supplier: string | null;
  orderQty: number;
  rate: number;
  currentStock: number;
  minStockLevel: number;
  suggestedQty: number;
  hasPriorOrder: boolean;
  lastPoNumber: string | null;
};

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
  const chartAnimate = !reducedMotion;

  const handleLowStockReorder = async (p: {
    id: string;
    shopId: string;
  }) => {
    try {
      const res = await api.get(`/products/${p.id}/reorder-suggestion`, {
        params: { shop_id: p.shopId },
      });
      const suggestion = res.data?.data as ReorderSuggestion;
      navigate('/purchase-orders/new', { state: { poPrefill: suggestion } });
      if (suggestion.hasPriorOrder && suggestion.supplier) {
        toast.success(`Opening PO with supplier ${suggestion.supplier}`);
      } else {
        toast.message('No prior PO for this product — pick a supplier on the order form');
      }
    } catch {
      toast.error('Could not load reorder details');
    }
  };

  const dashboard = data as DashboardViewData | undefined;
  // With "All plants" the same product appears once per plant, so the plant is shown to tell the rows apart.
  const showPlant = !dashboardShopId && shopList.length > 1;
  const plantName = (shopId?: string) => shopList.find((s) => s.id === shopId)?.shopName ?? '—';
  // Top products carry a plant only once the API returns shopId per row; until then the column stays hidden there.
  const topProducts = (dashboard?.topProducts ?? []) as Array<DashboardViewData['topProducts'][number] & { shopId?: string }>;
  const showTopPlant = showPlant && topProducts.some((p) => p.shopId);

  const lowStockReportPath = useMemo(() => {
    const params = new URLSearchParams({ tab: 'low-stock' });
    if (dashboardShopId) params.set('shopId', dashboardShopId);
    return `/reports?${params.toString()}`;
  }, [dashboardShopId]);

  const money = useMemo(
    () => moneyFormatter(dashboard?.baseCurrency ?? EMPTY_DASHBOARD.baseCurrency),
    [dashboard?.baseCurrency],
  );

  // Two strips of four, the stock position and the period's activity, so the
  // existing four-column tile layout is kept.
  const { stockCards, activityCards } = useMemo(() => {
    const ctx = dashboard?.kpiContext ?? EMPTY_DASHBOARD.kpiContext;
    const periodData = dashboard?.period ?? EMPTY_DASHBOARD.period;
    const added = ctx.productsAddedThisMonth;
    const productsContext =
      added > 0 ? `+${added.toLocaleString('en-IN')} this month` : 'No new products this month';
    const transactionTrend = computePeriodTrend(
      dashboard?.recentTransactions ?? 0,
      ctx.transactionsPriorPeriod,
    );
    const salesLabel = periodKpiLabel(periodKey, 'sales');
    const purchasesLabel = periodKpiLabel(periodKey, 'purchases');
    const salesContext = `${periodData.salesCount.toLocaleString('en-IN')} invoice${periodData.salesCount === 1 ? '' : 's'}${
      periodData.salesReturns > 0 ? ` · ${money(periodData.salesReturns)} returned` : ''
    }`;
    const outOfStock = dashboard?.outOfStockCount ?? 0;

    // Only tiles whose module this user can actually use.
    const stock = [
      {
        key: 'products',
        label: 'Total Products',
        numericValue: dashboard?.totalProducts ?? 0,
        context: productsContext,
        icon: Package,
        accent: 'sky' as const,
        ariaLabel: `Total Products: ${(dashboard?.totalProducts ?? 0).toLocaleString('en-IN')}. View products.`,
        path: '/products',
        onClick: () => navigate('/products'),
      },
      {
        key: 'stock-value',
        label: 'Inventory Value',
        numericValue: dashboard?.totalStockValue ?? 0,
        format: money,
        context: `Avg product value ${money(ctx.stockValueAvgPerProduct)}`,
        icon: DollarSign,
        accent: 'emerald' as const,
        tooltip:
          'Calculated using current quantity × unit cost across all inventory items.',
        ariaLabel: `Inventory Value: ${money(dashboard?.totalStockValue ?? 0)}. View products.`,
        path: '/products',
        onClick: () => navigate('/products'),
      },
      {
        key: 'low-stock',
        label: 'Low Stock Alerts',
        numericValue: dashboard?.lowStockCount ?? 0,
        context: `Critical: ${dashboard?.lowStockCriticalCount ?? 0} · Warning: ${dashboard?.lowStockWarningCount ?? 0}`,
        icon: AlertTriangle,
        accent: 'amber' as const,
        tooltip: 'Products at or below their minimum stock level, including those with none left.',
        ariaLabel: `Low Stock Alerts: ${dashboard?.lowStockCount ?? 0} items. View low stock report.`,
        path: lowStockReportPath,
        onClick: () => navigate(lowStockReportPath),
      },
      {
        key: 'out-of-stock',
        label: 'Out of Stock',
        numericValue: outOfStock,
        context: outOfStock > 0 ? 'Nothing left on hand at the location' : 'Every product has stock on hand',
        icon: Ban,
        accent: 'rose' as const,
        tooltip: 'Product locations with zero (or negative) stock on hand.',
        ariaLabel: `Out of Stock: ${outOfStock} items. View low stock report.`,
        path: lowStockReportPath,
        onClick: () => navigate(lowStockReportPath),
      },
    ].filter((card) => usable(card.path));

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

    return { stockCards: stock, activityCards: activity };
  }, [dashboard, lowStockReportPath, money, navigate, periodKey, usable]);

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
            <SelectTrigger className="h-9 w-full sm:w-[160px]" aria-label="Sales and purchases period">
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
              <SelectTrigger className="h-9 w-full sm:w-[200px]" aria-label="Plant">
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
        {/* KPI strips: stock position, then the selected period's activity. Two columns until the content area is wide enough for four. */}
        {widgetVisible('kpis') && <>
          <div className="metric-strip grid-cols-2! xl:grid-cols-4! max-xl:[&>*:nth-child(2n)]:border-r-0! max-xl:[&>*:nth-child(n+3)]:border-t! max-xl:[&>*:nth-child(n+3)]:border-t-border!" aria-label="Stock position">
            {isLoading
              ? Array.from({ length: 4 }).map((_, i) => <DashboardKpiCardSkeleton key={i} />)
              : stockCards.map((card) => <DashboardKpiCard {...card} key={card.key} />)}
          </div>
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
                <Skeleton className="h-[300px] w-full" />
              ) : !dashboard?.categoryBreakdown?.length ? (
                <div className="chart-empty"><Package /><strong>Your catalog starts here</strong><span>Add products with categories to see your inventory mix.</span><Button variant="outline" size="sm" onClick={() => navigate('/products/new')}>Add product</Button></div>
              ) : (
                <ResponsiveContainer width="100%" height={300}>
                  <PieChart>
                    <Pie
                      data={dashboard?.categoryBreakdown ?? []}
                      dataKey="count"
                      nameKey="category"
                      cx="50%"
                      cy="50%"
                      innerRadius={55}
                      outerRadius={95}
                      paddingAngle={2}
                      isAnimationActive={chartAnimate}
                      animationDuration={600}
                    >
                      {(dashboard?.categoryBreakdown ?? []).map((_, index) => (
                        <Cell
                          key={index}
                          fill={COLORS[index % COLORS.length]}
                        />
                      ))}
                    </Pie>
                    <Tooltip
                      contentStyle={{
                        backgroundColor: chart.tooltipBg,
                        border: `1px solid ${chart.tooltipBorder}`,
                        borderRadius: 8,
                        color: chart.tooltipFg,
                      }}
                    />
                    <Legend wrapperStyle={{ color: chart.legend }} formatter={legendLabel} />
                  </PieChart>
                </ResponsiveContainer>
              )}
            </CardContent>
          </Card>}
        </div>

        {widgetVisible('attention') && <DashboardInsightsPanel dashboard={dashboard} shopId={dashboardShopId} isLoading={isLoading} />}
        {/* Recent activity: stacked until the main column can fit both tables without clipping the status badges. */}
        <div className="grid gap-4 2xl:grid-cols-2">
          {widgetVisible('receipts') && <Card interactive className="surface-1">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">
                Recent Goods Receipts
              </CardTitle>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <TableSkeleton />
              ) : !dashboard?.recentGoodsReceipts?.length ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No recent goods receipts.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>GR Number</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Supplier</TableHead>
                      <TableHead className="text-right">Value</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dashboard.recentGoodsReceipts.map((gr, index) => (
                      <TableRow
                        key={gr.id}
                        className="motion-fade-up"
                        style={{ animationDelay: `${Math.min(index, 4) * 50}ms` }}
                      >
                        <TableCell className="whitespace-nowrap font-medium">
                          {gr.grNumber}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatRegionalDate(gr.grDate)}
                        </TableCell>
                        <TableCell className="max-w-[220px] truncate" title={gr.supplier}>{gr.supplier}</TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">
                          {formatAmount(gr.totalValue ?? 0)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          <StatusBadge status={gr.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>}

          {widgetVisible('issues') && <Card interactive className="surface-1">
            <CardHeader className="pb-2">
              <CardTitle className="text-sm font-semibold text-foreground">Recent Goods Issues</CardTitle>
            </CardHeader>
            <CardContent>
              {isLoading ? (
                <TableSkeleton />
              ) : !dashboard?.recentGoodsIssues?.length ? (
                <p className="text-sm text-muted-foreground py-8 text-center">
                  No recent goods issues.
                </p>
              ) : (
                <Table>
                  <TableHeader>
                    <TableRow>
                      <TableHead>GI Number</TableHead>
                      <TableHead>Date</TableHead>
                      <TableHead>Reason</TableHead>
                      <TableHead>Status</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {dashboard.recentGoodsIssues.map((gi, index) => (
                      <TableRow
                        key={gi.id}
                        className="motion-fade-up"
                        style={{ animationDelay: `${Math.min(index, 4) * 50}ms` }}
                      >
                        <TableCell className="whitespace-nowrap font-medium">
                          {gi.giNumber}
                        </TableCell>
                        <TableCell className="whitespace-nowrap">
                          {formatRegionalDate(gi.giDate)}
                        </TableCell>
                        <TableCell>{gi.issueReason}</TableCell>
                        <TableCell className="whitespace-nowrap">
                          <StatusBadge status={gi.status} />
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
              )}
            </CardContent>
          </Card>}
        </div>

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
                <div className="chart-empty">
                  <ReceiptText />
                  <strong>No sales yet</strong>
                  <span>Billed invoices for the selected plant will appear here.</span>
                  {usable('/pos') && (
                    <Button variant="outline" size="sm" onClick={() => navigate('/pos')}>Create sale</Button>
                  )}
                </div>
              ) : (
                <Table aria-label="Recent sales">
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
                    {dashboard.recentSales.map((sale) => (
                      <TableRow
                        key={sale.id}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => navigate(`/invoices/${sale.id}`)}
                      >
                        <TableCell className="font-medium">{sale.invoiceNumber}</TableCell>
                        <TableCell>{new Date(sale.invoiceDate).toLocaleDateString()}</TableCell>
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
                <div className="chart-empty">
                  <ArrowRightLeft />
                  <strong>No stock movements yet</strong>
                  <span>Receipts, issues, transfers and adjustments will appear here.</span>
                </div>
              ) : (
                <Table aria-label="Recent stock movements">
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
                    {dashboard.recentStockMovements.map((move) => (
                      <TableRow key={move.id}>
                        <TableCell>{new Date(move.date).toLocaleDateString()}</TableCell>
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
              )}
            </CardContent>
          </Card>}
        </div>

        {/* Top products by stock value */}
        {widgetVisible('top-products') && <Card className="surface-1">
          <CardHeader className="flex flex-row items-start justify-between gap-4 space-y-0 pb-2">
            <div className="space-y-1">
              <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
                <TrendingUp className="h-4 w-4 text-emerald-500" />
                Top Products by Stock Value
              </CardTitle>
              <p className="text-xs font-normal text-muted-foreground">
                Highest inventory value (unit cost × on-hand stock) for your plant.
              </p>
            </div>
            <Button
              variant="outline"
              size="sm"
              className="shrink-0"
              onClick={() => navigate('/products')}
            >
              View all products
              <ArrowRight className="ml-1.5 h-3.5 w-3.5" />
            </Button>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <TableSkeleton rows={5} />
            ) : !dashboard?.topProducts?.length ? (
              <p className="py-8 text-center text-sm text-muted-foreground">
                No products with stock value yet. Add products and post goods receipts to see rankings.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead className="w-10">#</TableHead>
                    <TableHead>Product Code</TableHead>
                    <TableHead>Description</TableHead>
                    {showTopPlant && <TableHead>Plant</TableHead>}
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Stock</TableHead>
                    <TableHead className="text-right">Unit Cost</TableHead>
                    <TableHead className="text-right">Stock Value</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {topProducts.map((p, index) => (
                    <TableRow
                      key={`${p.id}-${p.shopId ?? index}`}
                      className="cursor-pointer hover:bg-muted/50"
                      onClick={() => navigate('/products')}
                    >
                      <TableCell className="text-muted-foreground tabular-nums">
                        {index + 1}
                      </TableCell>
                      <TableCell className="font-medium">{p.productCode}</TableCell>
                      <TableCell className="max-w-[200px] truncate">{p.description}</TableCell>
                      {showTopPlant && <TableCell className="whitespace-nowrap">{plantName(p.shopId)}</TableCell>}
                      <TableCell>
                        <Badge variant="secondary" className="font-normal">
                          {p.category}
                        </Badge>
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{p.currentStock}</TableCell>
                      <TableCell className="text-right tabular-nums text-muted-foreground">
                        {formatAmount(p.unitCost)}
                      </TableCell>
                      <TableCell className="text-right font-medium tabular-nums">
                        {formatAmount(p.stockValue)}
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>}

        {/* Low stock alerts */}
        {widgetVisible('low-stock') && <Card className="surface-1">
          <CardHeader className="pb-2">
            <CardTitle className="flex items-center gap-2 text-sm font-semibold text-foreground">
              <TrendingDown className="h-4 w-4 text-amber-500" />
              Low Stock Alerts
            </CardTitle>
            <p className="text-xs text-muted-foreground font-normal">
              Click a row to start a purchase order with your last supplier and suggested qty.
            </p>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <TableSkeleton rows={3} />
            ) : !dashboard?.lowStockProducts?.length ? (
              <p className="text-sm text-muted-foreground py-8 text-center">
                All products are sufficiently stocked.
              </p>
            ) : (
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Product Code</TableHead>
                    <TableHead>Description</TableHead>
                    {showPlant && <TableHead>Plant</TableHead>}
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Current Stock</TableHead>
                    <TableHead className="text-right">Min Level</TableHead>
                    <TableHead>Severity</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {dashboard.lowStockProducts.map((p) => {
                    const isCritical =
                      p.currentStock === 0 ||
                      (p.minStockLevel > 0 && p.currentStock < 0.25 * p.minStockLevel);
                    const severity = isCritical ? 'Critical' : 'Warning';
                    const variant: 'destructive' | 'warning' = isCritical ? 'destructive' : 'warning';
                    return (
                      <TableRow
                        key={`${p.id}-${p.shopId}`}
                        className="cursor-pointer hover:bg-muted/50"
                        onClick={() => handleLowStockReorder(p)}
                      >
                        <TableCell className="font-medium">
                          {p.productCode}
                        </TableCell>
                        <TableCell>{p.description}</TableCell>
                        {showPlant && <TableCell className="whitespace-nowrap">{plantName(p.shopId)}</TableCell>}
                        <TableCell>
                          <Badge variant="secondary" className="font-normal">
                            {p.category}
                          </Badge>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          {p.currentStock}
                        </TableCell>
                        <TableCell className="text-right">
                          {p.minStockLevel}
                        </TableCell>
                        <TableCell>
                          <Badge variant={variant}>{severity}</Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })}
                </TableBody>
              </Table>
            )}
          </CardContent>
        </Card>}
        </div>
        <aside className="dashboard-context" aria-label="Workspace shortcuts">
          <section className="context-panel">
            <h2>Keep things moving</h2><p>Your most-used inventory actions, a click away.</p>
            <DashboardQuickActions usable={usable} onNavigate={navigate} />
          </section>
          <section className="context-panel">
            <h2>Needs your attention</h2>
            {isLoading ? <Skeleton className="mt-4 h-16 w-full" /> : isError ? <p>Attention summary is unavailable. Retry loading the dashboard.</p> : <>
              <div className="context-actions">
                {usable(lowStockReportPath) && <button onClick={() => navigate(lowStockReportPath)}><AlertTriangle /><span>{dashboard?.lowStockCount ?? 0} low-stock {(dashboard?.lowStockCount ?? 0) === 1 ? 'item' : 'items'}</span></button>}
                {usable(lowStockReportPath) && (dashboard?.outOfStockCount ?? 0) > 0 && <button onClick={() => navigate(lowStockReportPath)}><Ban /><span>{dashboard?.outOfStockCount ?? 0} out-of-stock {(dashboard?.outOfStockCount ?? 0) === 1 ? 'item' : 'items'}</span></button>}
                {usable('/purchase-orders') && <button onClick={() => navigate('/purchase-orders')}><ClipboardList /><span>{dashboard?.kpiContext?.pendingPurchaseOrders ?? 0} purchase {(dashboard?.kpiContext?.pendingPurchaseOrders ?? 0) === 1 ? 'order' : 'orders'} awaiting receipt</span></button>}
                {usable('/sales') && <button onClick={() => navigate('/sales')}><ArrowRight /><span>{dashboard?.kpiContext?.pendingSalesOrders ?? 0} sales {(dashboard?.kpiContext?.pendingSalesOrders ?? 0) === 1 ? 'order' : 'orders'} to fulfil</span></button>}
              </div>
              <p>Based on the selected plant and your current access.</p>
            </>}
          </section>
          <section className="context-panel context-note"><h2>One source of truth.</h2><p>Follow every movement from purchase to receipt, stock to sale. Your workspace stays connected.</p><button onClick={() => navigate('/help')}>Explore the workspace guide</button></section>
        </aside>
        </div>
        </>}
      </div>
    </AppLayout>
  );
}

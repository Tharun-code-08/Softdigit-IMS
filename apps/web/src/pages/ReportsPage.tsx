import { useState, useCallback, useMemo, useEffect } from 'react';
import { useSearchParams } from 'react-router-dom';
import {
  BarChart,
  Bar,
  XAxis,
  YAxis,
  CartesianGrid,
  Tooltip,
  ResponsiveContainer,
  PieChart,
  Pie,
  Cell,
  Legend,
} from 'recharts';
import {
  Download,
  ArrowLeft,
  ChevronRight,
  RefreshCw,
  Package,
  Printer,
  Store,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { useQueryClient } from '@tanstack/react-query';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  Table,
  TableBody,
  TableCell,
  TableFooter,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Select,
  SelectContent,
  SelectGroup,
  SelectItem,
  SelectLabel,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import { ColumnFilter } from '@/components/shared/column-filter';
import { StatusBadge } from '@/components/shared/status-badge';
import { Amount } from '@/components/shared/amount';
import { ChartTooltip, CHART_COLORS } from '@/components/shared/chart-tooltip';
import {
  downloadOrderReport,
  fetchRegisterForExport,
  useLowStockReport,
  useStockLedger,
  useGrRegister,
  useGiRegister,
  useShopSummary,
  usePoSummary,
  useSalesSummary,
  useExecutiveSummary,
  useInventoryAging,
  useRfqSummary,
  useSavedFilters,
  useCreateSavedFilter,
  useDeleteSavedFilter,
  reportKeys,
  type ReportFilters,
} from '@/hooks/use-reports';
import { useShops } from '@/hooks/use-shops';
import { useProductCategories } from '@/hooks/use-product-categories';
import { useProducts } from '@/hooks/use-products';
import { useAuthStore } from '@/store/authStore';
import { isOrgAdminUser } from '@/lib/roles';
import { hasPermission } from '@/lib/permissions';
import { AppLayout } from '@/components/AppLayout';
import { exportReportCsv } from '@/lib/report-csv-export';
import { checkExportAllowed } from '@/lib/export-gate';
import type { CsvColumn } from '@/lib/csv';
import { ReportsDateRangeBar, type ReportsDatePreset } from '@/components/reports/ReportsDateRangeBar';
import { ReportsSavedFiltersBar } from '@/components/reports/ReportsSavedFiltersBar';
import { ReportsHome } from '@/components/reports/ReportsHome';
import { REPORT_CATALOG, REPORT_GROUPS, isReportTab, type ReportTab } from '@/components/reports/report-catalog';
import {
  ChartEmpty,
  ReportBody,
  ReportError,
  ReportPager,
  TabKpiCard,
  isPaged,
  monthlyFromApi,
  reportFileName,
  usePageFor,
} from '@/components/reports/report-parts';
import { computePeriodTrend } from '@/lib/kpi-trend';
import ActionCenterReport from '@/components/reports/ActionCenterReport';
import DeadStockReport from '@/components/reports/DeadStockReport';
import ReorderIntelligenceReport from '@/components/reports/ReorderIntelligenceReport';
import ProductProfitabilityReport from '@/components/reports/ProductProfitabilityReport';
import { AcrossLink } from '@/components/reports/AcrossLink';
import { formatCompactMoney, formatMoney, formatRegionalDate } from '@/lib/format-money';
import { getRegionalFormat } from '@/lib/regional-format';
import { humanizeEnum } from '@/lib/labels';

const ALL = '_all';

/** Shared axis props for the small report charts. */
const AXIS = { fontSize: 11, tickLine: false, axisLine: false } as const;
const moneyValue = (value: number) => formatMoney(value);
const countLabel = (value: unknown) => Number(value ?? 0).toLocaleString(getRegionalFormat().locale);
const EMPTY_PERIOD = 'No data for this period. Try a wider date range.';

function formatDateInput(date: Date): string {
  const year = date.getFullYear();
  const month = `${date.getMonth() + 1}`.padStart(2, '0');
  const day = `${date.getDate()}`.padStart(2, '0');
  return `${year}-${month}-${day}`;
}

function defaultDateRange() {
  const today = new Date();
  const end = new Date(today.getFullYear(), today.getMonth(), today.getDate());
  const start = new Date(end);
  start.setDate(start.getDate() - 29);
  return { dateFrom: formatDateInput(start), dateTo: formatDateInput(end) };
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

function EmptyRow({ colSpan, message }: { colSpan: number; message: string }) {
  return (
    <TableRow>
      <TableCell colSpan={colSpan} className="text-center py-8 text-muted-foreground">
        {message}
      </TableCell>
    </TableRow>
  );
}

function ReportExportButton({
  onExport,
  disabled,
}: {
  onExport: () => void;
  disabled?: boolean;
}) {
  // Downloading a report needs report:export (enforced by the API for server exports).
  const canExport = useAuthStore((s) => hasPermission(s.user, 'report:export'));
  if (!canExport) return null;
  return (
    <Button variant="outline" size="sm" onClick={onExport} disabled={disabled} className="shrink-0 max-md:ml-auto print:hidden">
      <Download className="mr-1.5 h-4 w-4" />
      Export CSV
    </Button>
  );
}

function exportToast(ok: boolean | null) {
  if (ok) toast.success('Report exported.');
  else if (ok === false) toast.error('No rows to export.');
}

/** A download the API builds from every matching row; the plan gate and messages match exportToast. */
async function exportFromServer(rowCount: number, download: () => Promise<{ truncated: boolean }>) {
  if (!checkExportAllowed()) return;
  if (rowCount === 0) {
    exportToast(false);
    return;
  }
  try {
    const { truncated } = await download();
    if (truncated) toast.warning('Report exported. The file stops at the download row limit; narrow the period for the rest.');
    else exportToast(true);
  } catch (error) {
    const status = (error as { response?: { status?: number } })?.response?.status;
    toast.error(status === 403 ? 'You do not have permission to export this report.' : 'Could not export this report. Please retry.');
  }
}

/** Every row of a paged register, fetched for the CSV (the page only holds one page of rows). */
async function exportAllRows<T>(load: () => Promise<T[]>, write: (rows: T[]) => boolean | null) {
  if (!checkExportAllowed()) return;
  try {
    exportToast(write(await load()));
  } catch {
    toast.error('Could not export this report. Please retry.');
  }
}

type TabShellProps = {
  filters: ReportFilters;
  onChange: (f: Partial<ReportFilters>) => void;
  shops: Array<{ id: string; name: string }>;
  categoryOptions: Array<{ value: string; label: string }>;
};

/** Executive-summary KPIs that are rupee amounts (the rest are counts). */
const MONEY_KPI_KEYS = new Set(['revenue', 'inventory_value', 'po_value', 'open_po_value', 'gr_value']);

/** The report each executive-summary figure drills into. */
const KPI_REPORT: Record<string, ReportTab> = {
  revenue: 'sales-orders',
  sales_orders: 'sales-orders',
  inventory_value: 'shop-summary',
  low_stock: 'low-stock',
  po_value: 'purchase-orders',
  open_po_value: 'purchase-orders',
  gr_value: 'gr-register',
};

function RankingChart({ data, color, emptyText }: { data?: Array<{ label: string; value: number }>; color: string; emptyText: string }) {
  if (!data?.length) return <ChartEmpty message={emptyText} />;
  return (
    <ResponsiveContainer width="100%" height={190}>
      <BarChart layout="vertical" data={data} margin={{ top: 0, right: 16, left: 0, bottom: 0 }}>
        <XAxis type="number" {...AXIS} tickFormatter={(v: number) => formatCompactMoney(v)} />
        <YAxis
          dataKey="label"
          type="category"
          width={110}
          {...AXIS}
          tickFormatter={(v: string) => (v.length > 14 ? `${v.slice(0, 13)}…` : v)}
        />
        <Tooltip content={<ChartTooltip formatValue={moneyValue} />} cursor={{ fill: 'hsl(var(--muted))' }} />
        <Bar dataKey="value" name="Value" fill={color} radius={[0, 4, 4, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

function ExecutiveSummaryTab({ filters, onOpenReport }: Pick<TabShellProps, 'filters'> & { onOpenReport: (tab: ReportTab) => void }) {
  const query = useExecutiveSummary(filters);
  const { data, isLoading } = query;
  const kpis = Array.isArray(data?.kpis) ? data.kpis : [];

  if (query.isError) return <ReportError query={query} what="executive summary" />;

  // The API compares with the same number of days just before the period (not always 30).
  const periodDays = filters.dateFrom && filters.dateTo
    ? Math.max(1, Math.round((Date.parse(filters.dateTo) - Date.parse(filters.dateFrom)) / 86_400_000) + 1)
    : undefined;
  const priorLabel = periodDays ? `prior ${periodDays} ${periodDays === 1 ? 'day' : 'days'}` : 'prior period';

  const health: Array<[string, unknown]> = [
    ['Negative stock items', data?.systemHealth?.negativeStockCount],
    ['Failed emails (7d)', data?.systemHealth?.failedEmailCount],
    ['Pending outbox events', data?.systemHealth?.pendingOutboxCount],
    ['Draft POs older than 30 days', data?.systemHealth?.staleDraftCount],
  ];

  return (
    <ReportBody busy={query.isPlaceholderData}>
      <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 max-md:[&>*]:p-3! sm:grid-cols-2 xl:grid-cols-4">
        {isLoading
          ? Array.from({ length: 8 }).map((_, i) => <Skeleton key={i} className="h-[104px] w-full rounded-xl" />)
          : kpis.map((kpi: any) => {
              const trend = kpi.priorValue != null ? computePeriodTrend(kpi.value, kpi.priorValue, priorLabel) : undefined;
              const target = KPI_REPORT[kpi.key];
              const value = typeof kpi.value === 'number' ? (MONEY_KPI_KEYS.has(kpi.key) ? formatMoney(Math.round(kpi.value)) : countLabel(kpi.value)) : kpi.value;
              const delta = Number(kpi.value) - Number(kpi.priorValue ?? kpi.value);
              const tone = !trend || delta === 0 ? 'text-muted-foreground' : (delta > 0) !== (kpi.key === 'low_stock') ? 'text-emerald-600 dark:text-emerald-400' : 'text-rose-600 dark:text-rose-400';
              const body = (
                <>
                  <p className="flex items-center justify-between gap-2 text-xs font-medium text-muted-foreground">
                    <span className="truncate">{kpi.label}</span>
                    {target ? <ChevronRight className="h-3.5 w-3.5 shrink-0 opacity-0 transition group-hover:opacity-100 group-focus-visible:opacity-100" aria-hidden="true" /> : null}
                  </p>
                  <p className="mt-1.5 text-2xl max-md:text-xl font-semibold tabular-nums tracking-tight text-foreground">{value}</p>
                  {trend ? <p className={`mt-1 truncate max-md:whitespace-normal text-xs ${tone}`}>{trend.label}</p> : null}
                </>
              );
              return target ? (
                <button
                  key={kpi.key}
                  type="button"
                  onClick={() => onOpenReport(target)}
                  className="group rounded-xl border border-border bg-card p-4 text-left transition hover:border-primary/40 hover:shadow-sm focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                  aria-label={`${kpi.label}: ${value}. Open ${REPORT_CATALOG[target].label}`}
                >
                  {body}
                </button>
              ) : (
                <div key={kpi.key} className="rounded-xl border border-border bg-card p-4">{body}</div>
              );
            })}
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="surface-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">Critical alerts</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? (
              <Skeleton className="h-32 w-full" />
            ) : data?.alerts?.length ? (
              <div className="space-y-3 text-sm">
                {data.alerts.map((alert: any) => (
                  <div key={alert.label} className="flex items-center justify-between">
                    <span className="first-letter:uppercase">{alert.label}</span>
                    <span className="font-medium tabular-nums">{alert.count}</span>
                  </div>
                ))}
              </div>
            ) : (
              <p className="text-sm text-muted-foreground">No alerts for the selected period.</p>
            )}
          </CardContent>
        </Card>

        <Card className="surface-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">System health</CardTitle>
          </CardHeader>
          <CardContent className="space-y-2 text-sm">
            {health.map(([label, count]) => (
              <div key={label} className="flex items-center justify-between">
                <span className="text-muted-foreground">{label}</span>
                {isLoading ? <Skeleton className="h-4 w-8" /> : <span className="font-medium tabular-nums">{countLabel(count)}</span>}
              </div>
            ))}
          </CardContent>
        </Card>
      </div>

      <div className="grid gap-4 lg:grid-cols-2">
        <Card className="surface-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">Top suppliers by PO value</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-[190px] w-full" /> : (
              <RankingChart data={data?.rankings?.topSuppliers} color={CHART_COLORS[0]} emptyText="No purchase orders in this period. Try a wider date range." />
            )}
          </CardContent>
        </Card>
        <Card className="surface-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">Top customers by sales value</CardTitle>
          </CardHeader>
          <CardContent>
            {isLoading ? <Skeleton className="h-[190px] w-full" /> : (
              <RankingChart data={data?.rankings?.topCustomers} color={CHART_COLORS[1]} emptyText="No sales in this period. Try a wider date range." />
            )}
          </CardContent>
        </Card>
      </div>
    </ReportBody>
  );
}

function StatusPie({ data, colors }: { data: Array<{ name: string; value: number }>; colors: Record<string, string> }) {
  if (data.length === 0) return <ChartEmpty message={EMPTY_PERIOD} />;
  return (
    <ResponsiveContainer width="100%" height={180}>
      <PieChart>
        <Pie data={data} cx="50%" cy="50%" innerRadius={48} outerRadius={72} dataKey="value" paddingAngle={2}>
          {data.map((entry) => (
            <Cell key={entry.name} fill={colors[entry.name] ?? CHART_COLORS[5]} />
          ))}
        </Pie>
        <Tooltip content={<ChartTooltip />} />
        <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
      </PieChart>
    </ResponsiveContainer>
  );
}

function MonthlyMoneyChart({ data, name, color }: { data: Array<{ month: string; value: number }>; name: string; color: string }) {
  if (data.length === 0) return <ChartEmpty message={EMPTY_PERIOD} />;
  return (
    <ResponsiveContainer width="100%" height={180}>
      <BarChart data={data}>
        <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
        <XAxis dataKey="month" {...AXIS} />
        <YAxis {...AXIS} width={64} tickFormatter={(v: number) => formatCompactMoney(v)} />
        <Tooltip content={<ChartTooltip formatValue={moneyValue} />} cursor={{ fill: 'hsl(var(--muted))' }} />
        <Bar dataKey="value" name={name} fill={color} radius={[4, 4, 0, 0]} />
      </BarChart>
    </ResponsiveContainer>
  );
}

const PO_STATUS_COLORS: Record<string, string> = {
  Draft: CHART_COLORS[0],
  Confirmed: CHART_COLORS[1],
  Cancelled: CHART_COLORS[3],
};

function PurchaseOrdersTab({ filters, onChange }: Pick<TabShellProps, 'filters' | 'onChange'>) {
  const [page, setPage] = usePageFor(filters);
  const query = usePoSummary({ ...filters, page });
  const { data, isLoading } = query;
  const rows = useMemo(
    () =>
      (Array.isArray(data?.rows) ? data.rows : []) as Array<{
        id?: string;
        poNumber: string;
        poDate: string;
        supplier: string;
        status: string;
        totalValue: number;
      }>,
    [data],
  );
  const kpis = useMemo(() => data?.kpis ?? {}, [data]);
  const statusValue = filters.poStatus ?? ALL;

  const statusData = useMemo(() => {
    const confirmed = Number(kpis.confirmedCount ?? 0);
    const cancelled = Number(kpis.cancelledCount ?? 0);
    const total = Number(kpis.totalCount ?? 0);
    const draft = Math.max(0, total - confirmed - cancelled);
    return [
      { name: 'Draft', value: draft },
      { name: 'Confirmed', value: confirmed },
      { name: 'Cancelled', value: cancelled },
    ].filter((d) => d.value > 0);
  }, [kpis]);

  // Whole period (every page), worked out by the API.
  const monthlyPo = useMemo(() => monthlyFromApi(data?.monthly), [data]);

  const handleExport = () => {
    void exportFromServer(Number(kpis.totalCount ?? 0), () => downloadOrderReport('po', filters, reportFileName('po-report', filters)));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden max-md:justify-start max-md:gap-2 max-md:[&_input]:min-w-[40%] max-md:[&_input]:flex-1">
        <div className="flex flex-wrap items-center gap-2 max-md:contents">
          <Input
            className="h-9 w-[180px]"
            placeholder="PO number"
            aria-label="Filter by PO number"
            value={filters.poNumber ?? ''}
            onChange={(e) => onChange({ poNumber: e.target.value || undefined })}
          />
          <Input
            className="h-9 w-[180px]"
            placeholder="Supplier"
            aria-label="Filter by supplier"
            value={filters.supplier ?? ''}
            onChange={(e) => onChange({ supplier: e.target.value || undefined })}
          />
          <ColumnFilter
            label="STATUS"
            filterLabel="Filter by Status"
            value={statusValue}
            onChange={(v) => onChange({ poStatus: v === ALL ? undefined : v })}
            options={[
              { value: 'DRAFT', label: 'Draft' },
              { value: 'CONFIRMED', label: 'Confirmed' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
        </div>
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>

      {query.isError ? (
        <ReportError query={query} what="purchase orders" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4">
            <TabKpiCard label="Total POs" loading={isLoading} value={countLabel(kpis.totalCount)} />
            <TabKpiCard label="PO value" loading={isLoading} value={formatMoney(Number(kpis.totalValue ?? 0))} />
            <TabKpiCard label="Confirmed" loading={isLoading} value={countLabel(kpis.confirmedCount)} />
            <TabKpiCard label="Cancelled" loading={isLoading} value={countLabel(kpis.cancelledCount)} />
          </div>

          {!isLoading && (
            <div className="grid gap-4 md:grid-cols-2">
              <Card className="surface-1">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold text-foreground">Status distribution</CardTitle>
                </CardHeader>
                <CardContent>
                  <StatusPie data={statusData} colors={PO_STATUS_COLORS} />
                </CardContent>
              </Card>
              <Card className="surface-1">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold text-foreground">Monthly PO value</CardTitle>
                </CardHeader>
                <CardContent>
                  <MonthlyMoneyChart data={monthlyPo} name="PO value" color={CHART_COLORS[5]} />
                </CardContent>
              </Card>
            </div>
          )}

          {isLoading ? (
            <TableSkeleton />
          ) : (
            <Table data-mobile="scroll">
              <TableHeader>
                <TableRow>
                  <TableHead>PO number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <EmptyRow colSpan={5} message="No purchase orders in this period." />
                ) : (
                  rows.map((row, i) => (
                    <TableRow key={row.id ?? `${row.poNumber}-${i}`}>
                      <TableCell className="font-medium">{row.poNumber}</TableCell>
                      <TableCell>{formatRegionalDate(row.poDate)}</TableCell>
                      <TableCell>{row.supplier}</TableCell>
                      <TableCell>
                        <StatusBadge status={row.status} />
                      </TableCell>
                      <TableCell className="text-right"><Amount value={row.totalValue} /></TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
              {rows.length > 0 && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={4} className="font-medium">{isPaged(data?.pagination) ? 'Total (all pages)' : 'Total'}</TableCell>
                    <TableCell className="text-right font-semibold"><Amount value={Number(kpis.totalValue ?? 0)} /></TableCell>
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          )}
          <ReportPager pagination={data?.pagination} onPage={setPage} disabled={isLoading} />
        </ReportBody>
      )}
    </div>
  );
}

const SALES_STATUS_COLORS: Record<string, string> = {
  Other: CHART_COLORS[5],
  Confirmed: CHART_COLORS[0],
  Fulfilled: CHART_COLORS[1],
};

function SalesOrdersTab({ filters, onChange }: Pick<TabShellProps, 'filters' | 'onChange'>) {
  const [page, setPage] = usePageFor(filters);
  const query = useSalesSummary({ ...filters, page });
  const { data, isLoading } = query;
  const rows = useMemo(
    () =>
      (Array.isArray(data?.rows) ? data.rows : []) as Array<{
        id?: string;
        orderNumber: string;
        orderDate: string;
        customer: string;
        status: string;
        totalValue: number;
      }>,
    [data],
  );
  const kpis = useMemo(() => data?.kpis ?? {}, [data]);
  const statusValue = filters.salesStatus ?? ALL;

  // Whole period (every page), worked out by the API.
  const monthlyRevenue = useMemo(() => monthlyFromApi(data?.monthly), [data]);

  const statusData = useMemo(() => {
    const confirmed = Number(kpis.confirmedCount ?? 0);
    const fulfilled = Number(kpis.fulfilledCount ?? 0);
    const total = Number(kpis.totalCount ?? 0);
    const other = Math.max(0, total - confirmed - fulfilled);
    return [
      { name: 'Other', value: other },
      { name: 'Confirmed', value: confirmed },
      { name: 'Fulfilled', value: fulfilled },
    ].filter((d) => d.value > 0);
  }, [kpis]);

  const handleExport = () => {
    void exportFromServer(Number(kpis.totalCount ?? 0), () => downloadOrderReport('sales', filters, reportFileName('sales-report', filters)));
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden max-md:justify-start max-md:gap-2 max-md:[&_input]:min-w-[40%] max-md:[&_input]:flex-1">
        <div className="flex flex-wrap items-center gap-2 max-md:contents">
          <Input
            className="h-9 w-[180px]"
            placeholder="Order number"
            aria-label="Filter by order number"
            value={filters.orderNumber ?? ''}
            onChange={(e) => onChange({ orderNumber: e.target.value || undefined })}
          />
          <Input
            className="h-9 w-[180px]"
            placeholder="Customer"
            aria-label="Filter by customer"
            value={filters.customer ?? ''}
            onChange={(e) => onChange({ customer: e.target.value || undefined })}
          />
          <ColumnFilter
            label="STATUS"
            filterLabel="Filter by Status"
            value={statusValue}
            onChange={(v) => onChange({ salesStatus: v === ALL ? undefined : v })}
            options={[
              { value: 'DRAFT', label: 'Draft' },
              { value: 'CONFIRMED', label: 'Confirmed' },
              { value: 'FULFILLED', label: 'Fulfilled' },
              { value: 'CLOSED', label: 'Closed' },
              { value: 'CANCELLED', label: 'Cancelled' },
            ]}
          />
        </div>
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>

      {query.isError ? (
        <ReportError query={query} what="sales orders" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4">
            <TabKpiCard label="Total orders" loading={isLoading} value={countLabel(kpis.totalCount)} />
            <TabKpiCard label="Sales value" loading={isLoading} value={formatMoney(Number(kpis.totalValue ?? 0))} />
            <TabKpiCard label="Confirmed" loading={isLoading} value={countLabel(kpis.confirmedCount)} />
            <TabKpiCard label="Fulfilled" loading={isLoading} value={countLabel(kpis.fulfilledCount)} />
          </div>

          {!isLoading && (
            <div className="grid gap-4 md:grid-cols-2">
              <Card className="surface-1">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold text-foreground">Monthly revenue</CardTitle>
                </CardHeader>
                <CardContent>
                  <MonthlyMoneyChart data={monthlyRevenue} name="Revenue" color={CHART_COLORS[4]} />
                </CardContent>
              </Card>
              <Card className="surface-1">
                <CardHeader className="pb-2">
                  <CardTitle className="text-sm font-semibold text-foreground">Order status mix</CardTitle>
                </CardHeader>
                <CardContent>
                  <StatusPie data={statusData} colors={SALES_STATUS_COLORS} />
                </CardContent>
              </Card>
            </div>
          )}

          {isLoading ? (
            <TableSkeleton />
          ) : (
            <Table data-mobile="scroll">
              <TableHeader>
                <TableRow>
                  <TableHead>Order number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <EmptyRow colSpan={5} message="No sales orders in this period." />
                ) : (
                  rows.map((row, i) => (
                    <TableRow key={row.id ?? `${row.orderNumber}-${i}`}>
                      <TableCell className="font-medium">{row.orderNumber}</TableCell>
                      <TableCell>{formatRegionalDate(row.orderDate)}</TableCell>
                      <TableCell>{row.customer}</TableCell>
                      <TableCell>
                        <StatusBadge status={row.status} />
                      </TableCell>
                      <TableCell className="text-right"><Amount value={row.totalValue} /></TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
              {rows.length > 0 && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={4} className="font-medium">{isPaged(data?.pagination) ? 'Total (all pages)' : 'Total'}</TableCell>
                    <TableCell className="text-right font-semibold"><Amount value={Number(kpis.totalValue ?? 0)} /></TableCell>
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          )}
          <ReportPager pagination={data?.pagination} onPage={setPage} disabled={isLoading} />
        </ReportBody>
      )}
    </div>
  );
}

const AGING_BUCKETS = ['0-30', '31-60', '61-90', '90+'];
const AGING_BUCKET_COLORS = [CHART_COLORS[1], CHART_COLORS[5], CHART_COLORS[2], CHART_COLORS[3]];

function InventoryAgingTab({ filters, onChange, shops }: Pick<TabShellProps, 'filters' | 'onChange' | 'shops'>) {
  const query = useInventoryAging(filters);
  const { data, isLoading } = query;
  const buckets = Array.isArray(data?.buckets) ? data.buckets : [];
  const rows = Array.isArray(data?.rows) ? data.rows : [];
  const bucketValue = filters.agingBucket ?? ALL;
  const shopNames = useMemo(() => new Map(shops.map((s) => [s.id, s.name])), [shops]);
  const totalStock = rows.reduce((sum: number, row: any) => sum + Number(row.currentStock ?? 0), 0);
  const totalValue = rows.reduce((sum: number, row: any) => sum + Number(row.stockValue ?? 0), 0);

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-2 print:hidden">
        <ColumnFilter
          label="BUCKET"
          filterLabel="Filter by Aging Bucket"
          value={bucketValue}
          onChange={(v) => onChange({ agingBucket: v === ALL ? undefined : v })}
          options={[
            { value: '0-30', label: '0–30 days' },
            { value: '31-60', label: '31–60 days' },
            { value: '61-90', label: '61–90 days' },
            { value: '90+', label: '90+ days' },
          ]}
        />
      </div>

      {query.isError ? (
        <ReportError query={query} what="inventory aging report" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4">
            {isLoading
              ? AGING_BUCKETS.map((bucket) => <TabKpiCard key={bucket} label={`${bucket} days`} value="" loading />)
              : buckets.map((bucket: any) => (
                  <TabKpiCard key={bucket.bucket} label={`${bucket.bucket} days`} value={formatMoney(Number(bucket.totalValue ?? 0))} />
                ))}
          </div>

          {!isLoading && buckets.length > 0 && (
            <Card className="surface-1">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold text-foreground">Stock value by age bucket</CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={200}>
                  <BarChart data={buckets} margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="bucket" {...AXIS} fontSize={12} tickFormatter={(v: string) => `${v}d`} />
                    <YAxis {...AXIS} width={64} tickFormatter={(v: number) => formatCompactMoney(v)} />
                    <Tooltip content={<ChartTooltip formatValue={moneyValue} />} cursor={{ fill: 'hsl(var(--muted))' }} />
                    <Bar dataKey="totalValue" name="Stock value" radius={[4, 4, 0, 0]}>
                      {buckets.map((_: any, i: number) => (
                        <Cell key={i} fill={AGING_BUCKET_COLORS[i % AGING_BUCKET_COLORS.length]} />
                      ))}
                    </Bar>
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {isLoading ? (
            <TableSkeleton />
          ) : (
            <Table data-mobile="scroll">
              <TableHeader>
                <TableRow>
                  <TableHead>Product</TableHead>
                  <TableHead>Shop</TableHead>
                  <TableHead className="text-right">Stock</TableHead>
                  <TableHead className="text-right">Age (days)</TableHead>
                  <TableHead className="text-right">Value</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <EmptyRow colSpan={5} message={filters.agingBucket ? `No stock has been sitting ${filters.agingBucket} days.` : 'No stock on hand to age.'} />
                ) : (
                  rows.map((row: any) => (
                    <TableRow key={`${row.productCode}-${row.shopId}`}>
                      <TableCell>
                        <div className="font-medium">{row.productCode}</div>
                        <div className="text-xs text-muted-foreground">{row.description}</div>
                      </TableCell>
                      <TableCell>{row.shopName ?? shopNames.get(row.shopId) ?? '—'}</TableCell>
                      <TableCell className="text-right tabular-nums">{countLabel(row.currentStock)}</TableCell>
                      <TableCell className="text-right tabular-nums">{row.ageDays}</TableCell>
                      <TableCell className="text-right"><Amount value={row.stockValue} /></TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
              {rows.length > 0 && (
                <TableFooter>
                  <TableRow>
                    <TableCell colSpan={2} className="font-medium">Total</TableCell>
                    <TableCell className="text-right font-semibold tabular-nums">{countLabel(totalStock)}</TableCell>
                    <TableCell />
                    <TableCell className="text-right font-semibold"><Amount value={totalValue} /></TableCell>
                  </TableRow>
                </TableFooter>
              )}
            </Table>
          )}
        </ReportBody>
      )}
    </div>
  );
}

function RfqAnalyticsTab({ filters }: Pick<TabShellProps, 'filters'>) {
  const query = useRfqSummary(filters);
  const { data, isLoading } = query;

  const funnelData = useMemo(() => [
    { stage: 'Created', count: Number(data?.createdCount ?? 0), fill: CHART_COLORS[4] },
    { stage: 'Posted', count: Number(data?.postedCount ?? 0), fill: CHART_COLORS[0] },
    { stage: 'Awarded', count: Number(data?.awardedCount ?? 0), fill: CHART_COLORS[1] },
  ], [data]);

  if (query.isError) return <ReportError query={query} what="RFQ analytics" />;

  return (
    <ReportBody busy={query.isPlaceholderData}>
      <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-5">
        <TabKpiCard label="RFQs created" loading={isLoading} value={countLabel(data?.createdCount)} />
        <TabKpiCard label="RFQs posted" loading={isLoading} value={countLabel(data?.postedCount)} />
        <TabKpiCard label="RFQs awarded" loading={isLoading} value={countLabel(data?.awardedCount)} />
        <TabKpiCard label="Conversion" loading={isLoading} value={`${Number(data?.conversionPct ?? 0).toFixed(1)}%`} />
        <TabKpiCard label="Average cycle (days)" loading={isLoading} value={Number(data?.avgCycleDays ?? 0).toFixed(1)} />
      </div>

      {!isLoading && (
        <Card className="surface-1">
          <CardHeader className="pb-2">
            <CardTitle className="text-sm font-semibold text-foreground">RFQ conversion funnel</CardTitle>
          </CardHeader>
          <CardContent>
            {funnelData[0].count > 0 ? (
              <ResponsiveContainer width="100%" height={200}>
                <BarChart data={funnelData} margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                  <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                  <XAxis dataKey="stage" {...AXIS} fontSize={12} />
                  <YAxis {...AXIS} allowDecimals={false} />
                  <Tooltip content={<ChartTooltip />} cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Bar dataKey="count" name="RFQs" radius={[4, 4, 0, 0]}>
                    {funnelData.map((entry, i) => (
                      <Cell key={i} fill={entry.fill} />
                    ))}
                  </Bar>
                </BarChart>
              </ResponsiveContainer>
            ) : (
              <ChartEmpty message="No quotation requests in this period. Try a wider date range." />
            )}
          </CardContent>
        </Card>
      )}
    </ReportBody>
  );
}

const SEVERITY_COLORS: Record<string, string> = {
  'Out of stock': CHART_COLORS[3],
  'Critical': CHART_COLORS[2],
  'Very low': CHART_COLORS[4],
  'Low': CHART_COLORS[0],
};

function lowStockSeverity(currentStock: number, minStockLevel: number) {
  const ratio = minStockLevel > 0 ? currentStock / minStockLevel : 0;
  const label = ratio === 0 ? 'Out of stock' : ratio < 0.25 ? 'Critical' : ratio < 0.5 ? 'Very low' : 'Low';
  return { label, variant: (ratio < 0.25 ? 'destructive' : 'warning') as 'destructive' | 'warning' };
}

function RegisterSearch({ value, onChange, placeholder }: { value: string; onChange: (v: string) => void; placeholder: string }) {
  return (
    <Input
      className="h-9 w-[220px] max-md:grow-[9]!"
      type="search"
      placeholder={placeholder}
      aria-label={placeholder}
      value={value}
      onChange={(e) => onChange(e.target.value)}
    />
  );
}

function LowStockTab({
  filters,
  onChange,
  categoryOptions,
}: Pick<TabShellProps, 'filters' | 'onChange' | 'categoryOptions'>) {
  const [search, setSearch] = useState('');
  const [page, setPage] = usePageFor({ ...filters, search });
  const query = useLowStockReport({ ...filters, search, page });
  const { data, isLoading } = query;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const totalCount = data?.pagination?.totalCount ?? rows.length;

  const categoryValue = filters.category ?? ALL;

  // Bands cover every page, counted by the API.
  const severityData = useMemo(
    () => Object.entries(data?.summary.bands ?? {}).filter(([, value]) => value > 0).map(([name, value]) => ({ name, value })),
    [data],
  );

  const handleExport = () => {
    void exportAllRows(
      () => fetchRegisterForExport('low-stock', { ...filters, search }),
      (all) =>
        exportReportCsv('low-stock-report.csv', all, [
          { header: 'Product Code', value: (r) => r.productCode },
          { header: 'Description', value: (r) => r.description },
          { header: 'Category', value: (r) => r.category },
          { header: 'Current Stock', value: (r) => r.currentStock },
          { header: 'Min Level', value: (r) => r.minStockLevel },
        ]),
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden max-md:justify-start max-md:gap-2 max-md:[&_input]:min-w-[40%] max-md:[&_input]:flex-1">
        <div className="flex flex-wrap items-center gap-1 max-md:contents">
          <RegisterSearch value={search} onChange={setSearch} placeholder="Search product code or name" />
          <ColumnFilter
            label="CATEGORY"
            filterLabel="Filter by Category"
            value={categoryValue}
            onChange={(v) => onChange({ category: v === ALL ? undefined : v })}
            options={categoryOptions}
          />
        </div>
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>

      {query.isError ? (
        <ReportError query={query} what="low stock report" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          {!isLoading && severityData.length > 0 && (
            <Card className="surface-1">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold text-foreground">Severity breakdown · {countLabel(totalCount)} items</CardTitle>
              </CardHeader>
              <CardContent className="flex items-center justify-center">
                <ResponsiveContainer width="100%" height={190}>
                  <PieChart>
                    <Pie data={severityData} cx="50%" cy="50%" innerRadius={50} outerRadius={75} dataKey="value" paddingAngle={2}>
                      {severityData.map((entry) => (
                        <Cell key={entry.name} fill={SEVERITY_COLORS[entry.name] ?? CHART_COLORS[5]} />
                      ))}
                    </Pie>
                    <Tooltip content={<ChartTooltip />} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                  </PieChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}

          {isLoading ? (
            <TableSkeleton />
          ) : (
            <Table data-mobile="scroll">
              <TableHeader>
                <TableRow>
                  <TableHead>Product code</TableHead>
                  <TableHead>Description</TableHead>
                  <TableHead>Category</TableHead>
                  <TableHead className="text-right">Current stock</TableHead>
                  <TableHead className="text-right">Min level</TableHead>
                  <TableHead className="text-right">Shortfall</TableHead>
                  <TableHead>Severity</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {rows.length === 0 ? (
                  <EmptyRow colSpan={7} message={search ? 'No low-stock product matches this search.' : 'No product is below its minimum stock level.'} />
                ) : (
                  rows.map((item, index) => {
                    // At the minimum the shortfall is 0, not "-0".
                    const shortfall = Math.max(0, item.minStockLevel - item.currentStock);
                    const severity = lowStockSeverity(item.currentStock, item.minStockLevel);
                    return (
                      <TableRow key={`${item.id}-${index}`}>
                        <TableCell className="font-medium">{item.productCode}</TableCell>
                        <TableCell>{item.description}</TableCell>
                        <TableCell>
                          <Badge variant="secondary">{item.category}</Badge>
                        </TableCell>
                        <TableCell className="text-right font-medium tabular-nums">{countLabel(item.currentStock)}</TableCell>
                        <TableCell className="text-right tabular-nums">{countLabel(item.minStockLevel)}</TableCell>
                        <TableCell className="text-right font-medium tabular-nums text-destructive">
                          {shortfall > 0 ? `-${countLabel(shortfall)}` : '0'}
                        </TableCell>
                        <TableCell>
                          <Badge variant={severity.variant}>{severity.label}</Badge>
                        </TableCell>
                      </TableRow>
                    );
                  })
                )}
              </TableBody>
            </Table>
          )}
          <ReportPager pagination={data?.pagination} onPage={setPage} disabled={isLoading} />
        </ReportBody>
      )}
    </div>
  );
}

function StockLedgerTab({ filters }: Pick<TabShellProps, 'filters'>) {
  const [productId, setProductId] = useState(ALL);
  const [search, setSearch] = useState('');
  const ledgerFilters = { ...filters, productId: productId === ALL ? undefined : productId, search };
  const [page, setPage] = usePageFor(ledgerFilters);
  const query = useStockLedger({ ...ledgerFilters, page });
  const { data, isLoading } = query;
  const rows = useMemo(() => data?.rows ?? [], [data]);
  const { data: productList } = useProducts({ limit: 200, shopId: filters.shopId, companyCatalog: true });
  const productOptions = useMemo(
    () =>
      (productList?.items ?? productList?.data ?? []).map((p) => ({
        value: p.id,
        label: `${p.productCode} — ${p.description}`,
      })),
    [productList],
  );

  const handleExport = () => {
    void exportAllRows(
      () => fetchRegisterForExport('stock-ledger', ledgerFilters),
      (all) =>
        exportReportCsv(reportFileName('stock-ledger-report', filters), all, [
          { header: 'Date', value: (r) => formatRegionalDate(r.date) },
          { header: 'Product Code', value: (r) => r.productCode },
          { header: 'Description', value: (r) => r.description },
          { header: 'Type', value: (r) => humanizeEnum(r.type) },
          { header: 'In Qty', value: (r) => r.inQty },
          { header: 'Out Qty', value: (r) => r.outQty },
          { header: 'Balance', value: (r) => r.balance },
          { header: 'Reference', value: (r) => r.reference },
        ]),
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden max-md:justify-start max-md:gap-2 max-md:[&_input]:min-w-[40%] max-md:[&_input]:flex-1">
        <div className="flex flex-wrap items-center gap-1 max-md:contents">
          <RegisterSearch value={search} onChange={setSearch} placeholder="Search product or reference" />
          <ColumnFilter
            label="PRODUCT"
            filterLabel="Filter by Product"
            value={productId}
            onChange={setProductId}
            options={productOptions}
          />
        </div>
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>
      {query.isError ? (
        <ReportError query={query} what="stock ledger" />
      ) : isLoading ? (
        <TableSkeleton />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <p className="text-xs text-muted-foreground">Newest movements first.</p>
          <Table data-mobile="scroll">
            <TableHeader>
              <TableRow>
                <TableHead>Date</TableHead>
                <TableHead>Product</TableHead>
                <TableHead>Type</TableHead>
                <TableHead className="text-right">In qty</TableHead>
                <TableHead className="text-right">Out qty</TableHead>
                <TableHead className="text-right">Balance</TableHead>
                <TableHead>Reference</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <EmptyRow colSpan={7} message={search ? 'No stock movement matches this search.' : 'No stock movements in this period.'} />
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell>{formatRegionalDate(row.date)}</TableCell>
                    <TableCell>
                      <div className="font-medium">{row.productCode}</div>
                      <div className="text-xs text-muted-foreground">{row.description}</div>
                    </TableCell>
                    <TableCell>
                      <StatusBadge status={row.type} />
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums text-emerald-600 dark:text-emerald-400">
                      {row.inQty > 0 ? `+${countLabel(row.inQty)}` : '—'}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums text-red-600 dark:text-red-400">
                      {row.outQty > 0 ? `-${countLabel(row.outQty)}` : '—'}
                    </TableCell>
                    <TableCell className="text-right font-medium tabular-nums">{countLabel(row.balance)}</TableCell>
                    <TableCell className="text-muted-foreground">{row.reference}</TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <ReportPager pagination={data?.pagination} onPage={setPage} disabled={isLoading} />
        </ReportBody>
      )}
    </div>
  );
}

function GrRegisterTab({
  filters,
  onChange,
  categoryOptions,
}: Pick<TabShellProps, 'filters' | 'onChange' | 'categoryOptions'>) {
  const [search, setSearch] = useState('');
  const [page, setPage] = usePageFor({ ...filters, search });
  const query = useGrRegister({ ...filters, search, page });
  const { data, isLoading } = query;
  const rows = data?.rows ?? [];
  const { data: productList } = useProducts({
    limit: 200,
    shopId: filters.shopId,
    companyCatalog: true,
  });
  const productOptions = useMemo(
    () =>
      (productList?.items ?? productList?.data ?? []).map((p) => ({
        value: p.id,
        label: `${p.productCode} — ${p.description}`,
      })),
    [productList],
  );

  const statusValue = filters.grStatus ?? ALL;
  const categoryValue = filters.category ?? ALL;
  const productValue = filters.productId ?? ALL;
  // Totals of every page, from the API.
  const totalItems = data?.summary.itemCount ?? 0;
  const totalValue = data?.summary.totalValue ?? 0;

  const handleExport = () => {
    void exportAllRows(
      () => fetchRegisterForExport('gr-register', { ...filters, search }),
      (all) =>
        exportReportCsv(reportFileName('gr-register-report', filters), all, [
          { header: 'GR Number', value: (r) => r.grNumber },
          { header: 'Date', value: (r) => formatRegionalDate(r.grDate) },
          { header: 'Supplier', value: (r) => r.supplier },
          { header: 'Items', value: (r) => r.itemCount },
          { header: 'Total Value', value: (r) => r.totalValue },
          { header: 'Status', value: (r) => humanizeEnum(r.status) },
        ]),
    );
  };

  return (
    <div className="space-y-4">
      {/* Receipts carry no tax: GST is worked out on the supplier bill made from each receipt, and
          the Purchase register lists it (Compliance, with GST & TDS on). */}
      <div className="empty:hidden print:hidden">
        <AcrossLink module="compliance" to="/compliance/gst/registers?tab=purchases">
          Tax on these receipts: Purchase register, input GST and ITC by supplier bill (Compliance) →
        </AcrossLink>
      </div>
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden max-md:justify-start max-md:gap-2 max-md:[&_input]:min-w-[40%] max-md:[&_input]:flex-1">
        <div className="flex flex-wrap items-center gap-1 max-md:contents">
          <Input
            className="h-9 w-[170px]"
            placeholder="GR number"
            aria-label="Filter by GR number"
            value={filters.grNumber ?? ''}
            onChange={(e) => onChange({ grNumber: e.target.value || undefined })}
          />
          <RegisterSearch value={search} onChange={setSearch} placeholder="Search supplier or reference" />
          <ColumnFilter
            label="PRODUCT"
            filterLabel="Filter by Product"
            value={productValue}
            onChange={(v) => onChange({ productId: v === ALL ? undefined : v })}
            options={productOptions}
          />
          <ColumnFilter
            label="CATEGORY"
            filterLabel="Filter by Category"
            value={categoryValue}
            onChange={(v) => onChange({ category: v === ALL ? undefined : v })}
            options={categoryOptions}
          />
          <ColumnFilter
            label="STATUS"
            filterLabel="Filter by Status"
            value={statusValue}
            onChange={(v) => onChange({ grStatus: v === ALL ? undefined : v })}
            options={[
              { value: 'DRAFT', label: 'Draft' },
              { value: 'POSTED', label: 'Posted' },
            ]}
          />
        </div>
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>
      {query.isError ? (
        <ReportError query={query} what="goods receipts" />
      ) : isLoading ? (
        <TableSkeleton />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <Table data-mobile="scroll">
            <TableHeader>
              <TableRow>
                <TableHead>GR number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Supplier</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead className="text-right">Total value</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.length === 0 ? (
                <EmptyRow colSpan={6} message={search ? 'No goods receipt matches this search.' : 'No goods received in this period.'} />
              ) : (
                rows.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.grNumber}</TableCell>
                    <TableCell>{formatRegionalDate(row.grDate)}</TableCell>
                    <TableCell>{row.supplier}</TableCell>
                    <TableCell className="text-right tabular-nums">{countLabel(row.itemCount)}</TableCell>
                    <TableCell className="text-right"><Amount value={row.totalValue} /></TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
            {rows.length > 0 && (
              <TableFooter>
                <TableRow>
                  <TableCell colSpan={3} className="font-medium">{isPaged(data?.pagination) ? 'Total (all pages)' : 'Total'}</TableCell>
                  <TableCell className="text-right font-semibold tabular-nums">{countLabel(totalItems)}</TableCell>
                  <TableCell className="text-right font-semibold"><Amount value={totalValue} /></TableCell>
                  <TableCell />
                </TableRow>
              </TableFooter>
            )}
          </Table>
          <ReportPager pagination={data?.pagination} onPage={setPage} disabled={isLoading} />
        </ReportBody>
      )}
    </div>
  );
}

function GiRegisterTab({ filters }: Pick<TabShellProps, 'filters'>) {
  const [reasonFilter, setReasonFilter] = useState(ALL);
  const [search, setSearch] = useState('');
  const giFilters = { ...filters, search, giReason: reasonFilter === ALL ? undefined : reasonFilter };
  const [page, setPage] = usePageFor(giFilters);
  const query = useGiRegister({ ...giFilters, page });
  const { data, isLoading } = query;
  const filtered = useMemo(() => data?.rows ?? [], [data]);

  const reasonOptions = useMemo(
    () => (data?.summary.reasons ?? []).map((r) => ({ value: r, label: humanizeEnum(r) })),
    [data],
  );

  // Every page of the period, counted by the API.
  const monthlyTotals = useMemo(() => monthlyFromApi(data?.summary.monthly, (m) => m.count), [data]);

  const handleExport = () => {
    void exportAllRows(
      () => fetchRegisterForExport('gi-register', giFilters),
      (all) =>
        exportReportCsv(reportFileName('gi-register-report', filters), all, [
          { header: 'GI Number', value: (r) => r.giNumber },
          { header: 'Date', value: (r) => formatRegionalDate(r.giDate) },
          { header: 'Reason', value: (r) => humanizeEnum(r.issueReason) },
          { header: 'Items', value: (r) => r.itemCount },
          { header: 'Status', value: (r) => humanizeEnum(r.status) },
        ]),
    );
  };

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3 print:hidden max-md:justify-start max-md:gap-2 max-md:[&_input]:min-w-[40%] max-md:[&_input]:flex-1">
        <div className="flex flex-wrap items-center gap-1 max-md:contents">
          <RegisterSearch value={search} onChange={setSearch} placeholder="Search GI number or remarks" />
          <ColumnFilter
            label="REASON"
            filterLabel="Filter by Reason"
            value={reasonFilter}
            onChange={setReasonFilter}
            options={reasonOptions}
          />
        </div>
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>
      {query.isError ? (
        <ReportError query={query} what="goods issues" />
      ) : isLoading ? (
        <TableSkeleton />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <Table data-mobile="scroll">
            <TableHeader>
              <TableRow>
                <TableHead>GI number</TableHead>
                <TableHead>Date</TableHead>
                <TableHead>Reason</TableHead>
                <TableHead className="text-right">Items</TableHead>
                <TableHead>Status</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {filtered.length === 0 ? (
                <EmptyRow colSpan={5} message={search ? 'No goods issue matches this search.' : 'No goods issued in this period.'} />
              ) : (
                filtered.map((row) => (
                  <TableRow key={row.id}>
                    <TableCell className="font-medium">{row.giNumber}</TableCell>
                    <TableCell>{formatRegionalDate(row.giDate)}</TableCell>
                    <TableCell>{humanizeEnum(row.issueReason)}</TableCell>
                    <TableCell className="text-right tabular-nums">{countLabel(row.itemCount)}</TableCell>
                    <TableCell>
                      <StatusBadge status={row.status} />
                    </TableCell>
                  </TableRow>
                ))
              )}
            </TableBody>
          </Table>
          <ReportPager pagination={data?.pagination} onPage={setPage} disabled={isLoading} />

          {monthlyTotals.length > 1 && (
            <Card className="mt-2">
              <CardHeader>
                <CardTitle className="text-sm">Goods issues per month</CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={250}>
                  <BarChart data={monthlyTotals}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="month" {...AXIS} fontSize={12} />
                    <YAxis {...AXIS} fontSize={12} allowDecimals={false} />
                    <Tooltip content={<ChartTooltip />} cursor={{ fill: 'hsl(var(--muted))' }} />
                    <Bar dataKey="value" name="Issues" fill={CHART_COLORS[2]} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
        </ReportBody>
      )}
    </div>
  );
}

function ShopSummaryTab({ filters }: Pick<TabShellProps, 'filters'>) {
  const query = useShopSummary(filters);
  const { data, isLoading } = query;
  const rows = data ?? [];

  const handleExport = () => {
    exportToast(exportReportCsv(reportFileName('shop-summary-report', filters), rows, [
      { header: 'Shop', value: (r) => r.shopName },
      { header: 'Products', value: (r) => r.totalProducts },
      { header: 'Stock Value', value: (r) => r.totalStockValue },
      { header: 'Low Stock', value: (r) => r.lowStockCount },
      { header: 'Goods Receipts', value: (r) => r.totalGR },
      { header: 'Goods Issues', value: (r) => r.totalGI },
      { header: 'Sales Value', value: (r) => r.salesValue },
    ] as CsvColumn<(typeof rows)[number]>[]));
  };

  return (
    <div className="space-y-4">
      <div className="flex justify-end print:hidden">
        <ReportExportButton onExport={handleExport} disabled={isLoading || query.isError} />
      </div>
      {query.isError ? (
        <ReportError query={query} what="shop summary" />
      ) : isLoading ? (
        <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
          {Array.from({ length: 3 }).map((_, i) => (
            <Card key={i}>
              <CardContent className="p-6">
                <Skeleton className="mb-4 h-5 w-32" />
                <Skeleton className="mb-2 h-4 w-full" />
                <Skeleton className="h-4 w-3/4" />
              </CardContent>
            </Card>
          ))}
        </div>
      ) : rows.length === 0 ? (
        <div className="py-12 text-center text-muted-foreground">
          <Store className="mx-auto mb-3 h-10 w-10 opacity-50" aria-hidden="true" />
          <p>No store activity in this period.</p>
        </div>
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          {rows.length > 1 && (
            <Card className="surface-1">
              <CardHeader className="pb-2">
                <CardTitle className="text-sm font-semibold text-foreground">Stock and sales value by shop</CardTitle>
              </CardHeader>
              <CardContent>
                <ResponsiveContainer width="100%" height={220}>
                  <BarChart data={rows} margin={{ top: 0, right: 8, left: 0, bottom: 0 }}>
                    <CartesianGrid strokeDasharray="3 3" className="stroke-muted" />
                    <XAxis dataKey="shopName" {...AXIS} tickFormatter={(v: string) => v.length > 10 ? `${v.slice(0, 9)}…` : v} />
                    <YAxis {...AXIS} width={64} tickFormatter={(v: number) => formatCompactMoney(v)} />
                    <Tooltip content={<ChartTooltip formatValue={moneyValue} />} cursor={{ fill: 'hsl(var(--muted))' }} />
                    <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                    <Bar dataKey="totalStockValue" name="Stock value" fill={CHART_COLORS[0]} radius={[4, 4, 0, 0]} />
                    <Bar dataKey="salesValue" name="Sales value" fill={CHART_COLORS[4]} radius={[4, 4, 0, 0]} />
                  </BarChart>
                </ResponsiveContainer>
              </CardContent>
            </Card>
          )}
          <div className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {rows.map((shop) => (
              <Card key={shop.shopId}>
                <CardHeader className="pb-3">
                  <CardTitle className="flex items-center gap-2 text-base">
                    <Store className="h-4 w-4 text-muted-foreground" aria-hidden="true" />
                    {shop.shopName}
                  </CardTitle>
                </CardHeader>
                <CardContent className="space-y-2 text-sm">
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Products</span>
                    <span className="font-medium tabular-nums">{countLabel(shop.totalProducts)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Stock value</span>
                    <Amount value={shop.totalStockValue} className="font-medium" />
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Low stock</span>
                    <span className="font-medium tabular-nums text-amber-600 dark:text-amber-400">{countLabel(shop.lowStockCount)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Goods receipts</span>
                    <span className="font-medium tabular-nums">{countLabel(shop.totalGR)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Goods issues</span>
                    <span className="font-medium tabular-nums">{countLabel(shop.totalGI)}</span>
                  </div>
                  <div className="flex justify-between">
                    <span className="text-muted-foreground">Sales value</span>
                    <Amount value={shop.salesValue} className="font-medium" />
                  </div>
                </CardContent>
              </Card>
            ))}
          </div>
        </ReportBody>
      )}
    </div>
  );
}

export function ReportsPage() {
  const user = useAuthStore((s) => s.user);
  const isAdmin = isOrgAdminUser(user);
  const queryClient = useQueryClient();
  const [searchParams, setSearchParams] = useSearchParams();
  const tabParam = searchParams.get('tab');
  const activeTab: ReportTab = isReportTab(tabParam) ? tabParam : 'executive-summary';
  const shopIdParam = searchParams.get('shopId') ?? undefined;
  const onHome = !isReportTab(tabParam);
  const activeInfo = REPORT_CATALOG[activeTab];

  const [datePreset, setDatePreset] = useState<ReportsDatePreset>('30d');
  const [filters, setFilters] = useState<ReportFilters>(() => ({
    ...(shopIdParam ? { shopId: shopIdParam } : {}),
    ...defaultDateRange(),
  }));
  const [isRefreshing, setIsRefreshing] = useState(false);
  const { data: shopsData } = useShops();
  const { categories } = useProductCategories();
  const shops = (shopsData ?? []).map((s) => ({ id: s.id, name: s.shopName }));
  // Anyone who can see more than one store gets the store picker, not only admins.
  const showStorePicker = isAdmin || shops.length > 1;

  const { data: savedFilters = [] } = useSavedFilters(activeTab);
  const createSavedFilter = useCreateSavedFilter();
  const deleteSavedFilter = useDeleteSavedFilter();
  const [selectedFilterId, setSelectedFilterId] = useState<string | undefined>(undefined);

  useEffect(() => {
    if (shopIdParam) {
      setFilters((prev) => (prev.shopId === shopIdParam ? prev : { ...prev, shopId: shopIdParam }));
    }
  }, [shopIdParam]);

  useEffect(() => {
    setSelectedFilterId(undefined);
  }, [activeTab]);

  const categoryOptions = useMemo(
    () => categories.map((c) => ({ value: c.name, label: c.name })),
    [categories],
  );

  const updateFilters = useCallback((partial: Partial<ReportFilters>) => {
    setFilters((prev) => ({ ...prev, ...partial }));
  }, []);

  const handlePresetChange = useCallback(
    (preset: ReportsDatePreset, range: { from?: string; to?: string }) => {
      setDatePreset(preset);
      updateFilters({ dateFrom: range.from, dateTo: range.to });
    },
    [updateFilters],
  );

  const handleCustomChange = useCallback(
    (from?: string, to?: string) => {
      setDatePreset('custom');
      updateFilters({ dateFrom: from, dateTo: to });
    },
    [updateFilters],
  );

  const handleRefresh = useCallback(async () => {
    if (isRefreshing) return;
    setIsRefreshing(true);
    await queryClient.invalidateQueries({ queryKey: reportKeys.all });
    setIsRefreshing(false);
  }, [isRefreshing, queryClient]);

  const handleTabChange = useCallback(
    (value: string) => {
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        next.set('tab', value);
        return next;
      });
    },
    [setSearchParams],
  );

  const openReportsHome = useCallback(() => {
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev);
      next.delete('tab');
      return next;
    });
  }, [setSearchParams]);

  // One store filter for every tab. The API re-checks the store against the
  // user's scope and answers 403 for any other.
  const handleStoreChange = useCallback(
    (value: string) => {
      const shopId = value === ALL ? undefined : value;
      updateFilters({ shopId });
      setSearchParams((prev) => {
        const next = new URLSearchParams(prev);
        if (shopId) next.set('shopId', shopId);
        else next.delete('shopId');
        return next;
      });
    },
    [setSearchParams, updateFilters],
  );

  const reportFilterPayload = useMemo(() => {
    const prune = (payload: Record<string, unknown>) =>
      Object.fromEntries(
        Object.entries(payload).filter(([, value]) => value !== undefined && value !== ''),
      );
    switch (activeTab) {
      case 'purchase-orders':
        return prune({
          shopId: filters.shopId,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          poNumber: filters.poNumber,
          supplier: filters.supplier,
          poStatus: filters.poStatus,
        });
      case 'sales-orders':
        return prune({
          shopId: filters.shopId,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          orderNumber: filters.orderNumber,
          customer: filters.customer,
          salesStatus: filters.salesStatus,
        });
      case 'gr-register':
        return prune({
          shopId: filters.shopId,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          grNumber: filters.grNumber,
          grStatus: filters.grStatus,
          productId: filters.productId,
          category: filters.category,
        });
      case 'inventory-aging':
        return prune({
          shopId: filters.shopId,
          agingBucket: filters.agingBucket,
        });
      case 'low-stock':
        return prune({ shopId: filters.shopId, category: filters.category });
      case 'action-center':
      case 'dead-stock':
        return prune({ shopId: filters.shopId });
      default:
        return prune({
          shopId: filters.shopId,
          dateFrom: filters.dateFrom,
          dateTo: filters.dateTo,
          category: filters.category,
        });
    }
  }, [activeTab, filters]);

  const handleSaveFilter = useCallback(
    async (name: string) => {
      try {
        await createSavedFilter.mutateAsync({ reportType: activeTab, name, filterJson: reportFilterPayload });
        await queryClient.invalidateQueries({ queryKey: reportKeys.savedFilters(activeTab) });
        toast.success(`Saved view "${name}".`);
        return true;
      } catch {
        toast.error('Could not save this view. Please retry.');
        return false;
      }
    },
    [activeTab, createSavedFilter, queryClient, reportFilterPayload],
  );

  const handleDeleteFilter = useCallback(
    async (id: string) => {
      try {
        await deleteSavedFilter.mutateAsync(id);
        await queryClient.invalidateQueries({ queryKey: reportKeys.savedFilters(activeTab) });
        setSelectedFilterId(undefined);
        toast.success('Saved view deleted.');
      } catch {
        toast.error('Could not delete this view. Please retry.');
      }
    },
    [activeTab, deleteSavedFilter, queryClient],
  );

  const handleSelectSavedFilter = useCallback(
    (filter: { id: string; filterJson: Record<string, unknown> } | null) => {
      if (!filter) {
        setSelectedFilterId(undefined);
        return;
      }
      setSelectedFilterId(filter.id);
      const payload = (filter.filterJson ?? {}) as Partial<ReportFilters>;
      setFilters((prev) => ({ ...prev, ...payload }));
      if ('dateFrom' in payload || 'dateTo' in payload) {
        setDatePreset('custom');
      }
    },
    [],
  );

  // Reorder intelligence works on one store: the picked one, else the user's own store,
  // else the only store they can see.
  const reorderShopId = filters.shopId ?? user?.shopId ?? (shops.length === 1 ? shops[0].id : undefined);

  function renderReport(tab: ReportTab) {
    const tabProps: TabShellProps = { filters, onChange: updateFilters, shops, categoryOptions };
    const inCard = (node: React.ReactNode) => (
      <Card className="m-flat">
        <CardContent className="pt-6 max-md:p-0!">{node}</CardContent>
      </Card>
    );
    switch (tab) {
      case 'executive-summary':
        return <ExecutiveSummaryTab filters={filters} onOpenReport={handleTabChange} />;
      case 'purchase-orders':
        return inCard(<PurchaseOrdersTab filters={filters} onChange={updateFilters} />);
      case 'sales-orders':
        return inCard(<SalesOrdersTab filters={filters} onChange={updateFilters} />);
      case 'low-stock':
        return inCard(<LowStockTab {...tabProps} />);
      case 'stock-ledger':
        return inCard(<StockLedgerTab filters={filters} />);
      case 'gr-register':
        return inCard(<GrRegisterTab {...tabProps} />);
      case 'gi-register':
        return inCard(<GiRegisterTab filters={filters} />);
      case 'shop-summary':
        return inCard(<ShopSummaryTab filters={filters} />);
      case 'inventory-aging':
        return inCard(<InventoryAgingTab {...tabProps} />);
      case 'rfq-analytics':
        return inCard(<RfqAnalyticsTab filters={filters} />);
      case 'action-center':
        return <ActionCenterReport shopId={filters.shopId} onOpenReport={(next) => handleTabChange(next)} />;
      case 'dead-stock':
        return <DeadStockReport shopId={filters.shopId} />;
      case 'reorder-intelligence':
        return reorderShopId ? (
          <ReorderIntelligenceReport shopId={reorderShopId} dateFrom={filters.dateFrom} dateTo={filters.dateTo} />
        ) : (
          <Card>
            <CardContent className="py-16 text-center">
              <Package className="mx-auto mb-3 h-10 w-10 opacity-40 text-muted-foreground" aria-hidden="true" />
              <p className="text-sm text-muted-foreground">Pick a store above to see what to reorder there.</p>
            </CardContent>
          </Card>
        );
      case 'product-profitability':
        return (
          <>
            <div className="mb-4 print:hidden">
              <AcrossLink module="accounting" to="/accounting/reports/profit-and-loss">
                Profit and loss from the books (Accounting) →
              </AcrossLink>
            </div>
            <ProductProfitabilityReport shopId={filters.shopId} dateFrom={filters.dateFrom} dateTo={filters.dateTo} />
          </>
        );
      default:
        return null;
    }
  }

  return (
    <AppLayout active="Reports">
      <div className="mx-auto max-w-6xl space-y-5">
        {onHome ? (
          <>
            <div>
              <h1 className="text-2xl font-semibold max-md:font-bold max-md:tracking-tight text-foreground">Reports</h1>
              <p className="mt-1 text-sm text-muted-foreground">Pick a report to open it. Sales, stock and buying reports work for any period and store.</p>
            </div>
            <ReportsHome onOpen={handleTabChange} />
          </>
        ) : (
          <>
            {/* One report at a time: back to the list, what it is, switch to another. */}
            <div className="flex flex-col gap-3 sm:flex-row sm:items-end sm:justify-between">
              <div className="min-w-0">
                <button
                  type="button"
                  onClick={openReportsHome}
                  className="mb-2 inline-flex items-center gap-1.5 rounded-md text-sm font-medium text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring print:hidden"
                >
                  <ArrowLeft className="h-4 w-4" aria-hidden="true" /> All reports
                </button>
                <h1 className="text-2xl font-semibold max-md:font-bold max-md:tracking-tight text-foreground">{activeInfo.label}</h1>
                <p className="mt-1 text-sm text-muted-foreground">{activeInfo.description}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2 max-md:[&>:first-child]:flex-1 print:hidden">
                <Select value={activeTab} onValueChange={handleTabChange}>
                  <SelectTrigger className="h-9 w-[210px]" aria-label="Switch report">
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    {/* Only the reports of this page: Accounts and Tax reports have pages of their own. */}
                    {REPORT_GROUPS.filter((group) => group.tabs.length > 0).map((group) => (
                      <SelectGroup key={group.label}>
                        <SelectLabel>{group.label}</SelectLabel>
                        {group.tabs.map((tab) => (
                          <SelectItem key={tab} value={tab}>{REPORT_CATALOG[tab].label}</SelectItem>
                        ))}
                      </SelectGroup>
                    ))}
                  </SelectContent>
                </Select>
                <Button variant="outline" size="icon" className="h-9 w-9" onClick={handleRefresh} disabled={isRefreshing} aria-label="Refresh report" title="Refresh">
                  <RefreshCw className={isRefreshing ? 'h-4 w-4 animate-spin' : 'h-4 w-4'} />
                </Button>
                <Button variant="outline" size="icon" className="h-9 w-9" onClick={() => window.print()} aria-label="Print report" title="Print">
                  <Printer className="h-4 w-4" />
                </Button>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-4 gap-y-2 rounded-xl border border-border bg-card px-4 py-3 print:hidden max-md:gap-2 max-md:border-0 max-md:bg-transparent max-md:p-0">
              {activeInfo.dated ? (
                <ReportsDateRangeBar
                  preset={datePreset}
                  dateFrom={filters.dateFrom}
                  dateTo={filters.dateTo}
                  onPresetChange={handlePresetChange}
                  onCustomChange={handleCustomChange}
                />
              ) : (
                <p className="text-sm text-muted-foreground max-md:w-full">
                  {activeTab === 'action-center' ? 'Shows what needs attention today.' : 'Shows stock as it stands today.'}
                </p>
              )}
              {showStorePicker && (
                shops.length === 0 ? <Skeleton className="h-9 w-[200px]" /> : (
                  <Select value={filters.shopId ?? ALL} onValueChange={handleStoreChange}>
                    <SelectTrigger className="h-9 w-[200px] max-md:min-w-[45%] max-md:flex-1" aria-label="Store filter for all reports">
                      <SelectValue placeholder="All stores" />
                    </SelectTrigger>
                    <SelectContent>
                      <SelectItem value={ALL}>All stores</SelectItem>
                      {shops.map((shop) => (
                        <SelectItem key={shop.id} value={shop.id}>
                          {shop.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                )
              )}
              <div className="max-md:w-full sm:ml-auto">
                <ReportsSavedFiltersBar
                  filters={savedFilters}
                  selectedId={selectedFilterId}
                  onSelect={handleSelectSavedFilter}
                  onSave={handleSaveFilter}
                  onDelete={handleDeleteFilter}
                  isSaving={createSavedFilter.isPending}
                  isDeleting={deleteSavedFilter.isPending}
                />
              </div>
            </div>

            {/* The period and store, for a printed copy (the filter strip is hidden on paper). */}
            <p className="hidden text-sm text-muted-foreground print:block">
              {activeInfo.dated && filters.dateFrom && filters.dateTo ? `${formatRegionalDate(filters.dateFrom)} – ${formatRegionalDate(filters.dateTo)} · ` : ''}
              {filters.shopId ? shops.find((s) => s.id === filters.shopId)?.name ?? '' : 'All stores'}
            </p>

            {renderReport(activeTab)}
          </>
        )}
      </div>
    </AppLayout>
  );
}

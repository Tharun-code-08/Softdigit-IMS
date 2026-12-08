import { useCallback, useEffect, useMemo, useState } from 'react';
import { BarChart3, Download, FileDown, FileSpreadsheet, TrendingUp } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { PageHeader } from '@/components/shared/page-header';
import { AcrossLink } from '@/components/reports/AcrossLink';
import { ChartTooltip as ThemedTooltip, CHART_COLORS } from '@/components/shared/chart-tooltip';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { api } from '@/api/client';
import { formatRegionalDate } from '@/lib/format-money';
import { getRegionalFormat } from '@/lib/regional-format';
import { Input } from '@/components/ui/input';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import {
  Bar,
  BarChart,
  CartesianGrid,
  Legend,
  Line,
  LineChart,
  ResponsiveContainer,
  Tooltip as ChartTooltip,
  XAxis,
  YAxis,
} from 'recharts';
import { apiData } from '@/lib/api-data';

const types = [
  'consolidated-dashboard', 'overview', 'store-comparison', 'daily-sales', 'sales', 'product-sales', 'category-sales', 'template-sales',
  'product-performance', 'purchasing', 'inventory', 'low-stock', 'stock-movement', 'sales-returns', 'purchase-returns',
  'customers', 'customer-outstanding', 'supplier-outstanding', 'gst-summary', 'cash-closing', 'shops',
] as const;
type ReportType = (typeof types)[number];

const PAGINATED: ReportType[] = ['daily-sales', 'customer-outstanding', 'supplier-outstanding', 'cash-closing', 'product-sales', 'category-sales', 'template-sales', 'product-performance'];
const PAGE_SIZE = 50;
// Takes unknown because chart tooltips pass recharts' ValueType, which may be undefined.
const currencyLabel = (value: unknown): string => {
  if (value === undefined || value === null) return '';
  // Amounts can be in several currencies here, so they are grouped in the workspace locale without a symbol.
  return Number.isFinite(Number(value)) ? Number(value).toLocaleString(getRegionalFormat().locale, { maximumFractionDigits: 2 }) : String(value);
};
/** Short axis labels in the workspace locale (12K, 3.4M / 3.4 lakh style compact notation). */
const compactLabel = (value: number): string => new Intl.NumberFormat(getRegionalFormat().locale, { notation: 'compact', maximumFractionDigits: 1 }).format(value);
/** "consolidated-dashboard" / "net_sales" → "Consolidated dashboard" / "Net sales". */
const humanize = (value: string): string => {
  const words = value.replace(/([a-z])([A-Z])/g, '$1 $2').replace(/[-_]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : value;
};
/** Names for the sections a report returns; anything else falls back to humanize. */
const SECTION_LABELS: Record<string, string> = {
  rows: 'Details',
  items: 'Items',
  byRate: 'By tax rate',
  hsn: 'HSN summary',
  trend: 'Daily trend',
  topProducts: 'Top products',
  stores: 'Stores',
  inventoryValuation: 'Inventory valuation',
  valuation: 'Valuation',
  cashSummary: 'Cash summary',
  returnsByStore: 'Returns by store',
  customerOutstanding: 'Customer outstanding',
  supplierOutstanding: 'Supplier outstanding',
  inventoryByCategory: 'Inventory by category',
};
const sectionLabel = (name: string): string => name.split(' · ').map((part) => SECTION_LABELS[part] ?? humanize(part)).join(' · ');
/** What the two chart series mean for each report (GST plots tax and taxable value, not returns). */
const seriesLabels = (type: ReportType): { net: string; returns: string } => {
  switch (type) {
    case 'gst-summary': return { net: 'Tax', returns: 'Taxable value' };
    case 'product-performance': return { net: 'Profit', returns: 'Returns' };
    case 'customer-outstanding':
    case 'supplier-outstanding': return { net: 'Outstanding', returns: 'Returns' };
    default: return { net: 'Net sales', returns: 'Returns' };
  }
};
const fieldClass = 'h-9 rounded-md border border-input bg-background px-3 text-sm font-normal';
const round = (value: number): number => Math.round(value * 100) / 100;
type ChartPoint = { name: string; net: number; returns?: number };
type SortState = { section: string; key: string; dir: 'asc' | 'desc' } | null;

const asNumber = (value: unknown): number | null => {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null;
  if (typeof value === 'string' && value.trim() !== '' && Number.isFinite(Number(value))) return Number(value);
  return null;
};

/** Rows whose any cell contains the search text (case-insensitive). */
export function filterReportRows(rows: Record<string, unknown>[], search: string): Record<string, unknown>[] {
  const query = search.trim().toLowerCase();
  if (!query) return rows;
  return rows.filter((row) => Object.values(row).some((value) => String(value ?? '').toLowerCase().includes(query)));
}

/** Rows sorted by one column: numerically when both cells are numbers, else as text. */
export function sortReportRows(rows: Record<string, unknown>[], key: string, dir: 'asc' | 'desc'): Record<string, unknown>[] {
  const factor = dir === 'asc' ? 1 : -1;
  return [...rows].sort((a, b) => {
    const left = asNumber(a[key]);
    const right = asNumber(b[key]);
    if (left !== null && right !== null) return (left - right) * factor;
    return String(a[key] ?? '').localeCompare(String(b[key] ?? ''), undefined, { numeric: true }) * factor;
  });
}

/** A column is numeric when every non-empty value is a number or a numeric string (money comes as decimal strings). */
const numericColumn = (rows: Record<string, unknown>[], key: string): boolean => {
  let seen = false;
  for (const row of rows) {
    const value = row[key];
    if (value === null || value === undefined || value === '') continue;
    if (typeof value === 'number' || (typeof value === 'string' && Number.isFinite(Number(value)))) { seen = true; continue; }
    return false;
  }
  return seen;
};

/** Internal identifiers (shop_id, customerId) stay out of the table; drill-down still reads row.shop_id. */
const isIdColumn = (key: string): boolean => /(^|_)id$|[a-z]Id$/.test(key);
const ISO_DATE = /^\d{4}-\d{2}-\d{2}(T[\d:.]+Z?)?$/;
const visibleColumns = (rows: Record<string, unknown>[]): string[] => {
  const keys = Object.keys(rows[0] ?? {});
  const shown = keys.filter((key) => !isIdColumn(key));
  return shown.length ? shown : keys;
};
const cellLabel = (value: unknown, numeric: boolean): string => {
  if (value === null || value === undefined) return '';
  if (numeric) return currencyLabel(value);
  if (typeof value === 'string' && ISO_DATE.test(value)) {
    // A date-only value is a calendar day: format it in UTC so it can't shift a day west of UTC.
    return value.length === 10 ? formatRegionalDate(value, { ...getRegionalFormat(), timeZone: 'UTC' }) : formatRegionalDate(value);
  }
  return String(value);
};

export function EnterpriseReportsPage() {
  const [type, setType] = useState<ReportType>('consolidated-dashboard');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [stores, setStores] = useState<{ id: string; shopName: string }[]>([]);
  const [selectedStores, setSelectedStores] = useState<string[]>([]);
  const [page, setPage] = useState(1);
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<SortState>(null);
  const canExport = useAuthStore((s) => hasPermission(s.user, 'report:export'));
  useEffect(() => {
    void api.get('/shops').then((response) => {
      const value = apiData(response);
      const rows = Array.isArray(value) ? value : value?.items ?? value?.data ?? [];
      setStores(rows);
    }).catch(() => setStores([]));
  }, []);
  const [result, setResult] = useState<Record<string, unknown> | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [exportError, setExportError] = useState<string | null>(null);

  const load = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const response = await api.get('/reports/enterprise', { params: { type, date_from: from || undefined, date_to: to || undefined, shop_ids: selectedStores.join(',') || undefined, page, limit: PAGE_SIZE } });
      setResult(apiData(response));
    } catch {
      setResult(null);
      setError('Could not load this report. Please retry.');
    } finally {
      setLoading(false);
    }
  }, [from, to, type, selectedStores, page]);
  useEffect(() => { void load(); }, [load]);

  const data = useMemo(() => (result?.data ?? result ?? {}) as Record<string, unknown>, [result]);
  // Some reports nest sections inside another container (store comparison returns
  // {rows, valuation}); every object-shaped section still renders as its own table.
  const objectArrays: { name: string; rows: Record<string, unknown>[] }[] = useMemo(() => {
    const found: { name: string; rows: Record<string, unknown>[] }[] = [];
    const push = (name: string, rows: unknown[]) => {
      if (rows.length > 0 && rows.every((item) => item && typeof item === 'object' && !Array.isArray(item))) {
        found.push({ name, rows: rows as Record<string, unknown>[] });
      }
    };
    for (const key of ['rows', 'items', 'byRate', 'hsn', 'trend', 'topProducts', 'stores', 'inventoryValuation', 'valuation', 'cashSummary', 'returnsByStore', 'customerOutstanding', 'supplierOutstanding', 'inventoryByCategory']) {
      const value = data[key];
      if (Array.isArray(value)) {
        push(key, value);
      } else if (value && typeof value === 'object') {
        for (const [innerKey, inner] of Object.entries(value as Record<string, unknown>)) {
          if (Array.isArray(inner)) push(key === innerKey ? key : `${key} · ${innerKey}`, inner);
        }
      }
    }
    return found;
  }, [data]);
  const rows = objectArrays.find((section) => section.name === 'rows')?.rows
    ?? objectArrays.find((section) => section.name === 'items')?.rows
    ?? [];
  const pagination = data.pagination as { page: number; totalCount: number } | undefined;
  const hasMore = pagination ? page * PAGE_SIZE < pagination.totalCount : (PAGINATED.includes(type) && rows.length >= PAGE_SIZE);
  const reconciliation = data.reconciliation;
  const reconciliationNote = reconciliation && typeof reconciliation === 'object' && 'note' in reconciliation
    ? String((reconciliation as Record<string, unknown>).note)
    : null;
  const summary = data && rows.length === 0 && objectArrays.length === 0
    ? Object.entries(data).filter(([, value]) => ['string', 'number'].includes(typeof value))
    : [];

  // Server-rendered Drill-down: every store row narrows the request to that
  // store. The backend re-authorizes the narrowed selection, so a foreign store
  // can never widen an owner report.
  const drillDown = (shopId: unknown) => {
    if (typeof shopId === 'string' && shopId) {
      setSelectedStores([shopId]);
      setPage(1);
    }
  };

  const download = async (format: 'csv' | 'excel' | 'pdf') => {
    setExportError(null);
    try {
      const response = await api.get('/reports/enterprise/export', {
        params: { type, date_from: from || undefined, date_to: to || undefined, shop_ids: selectedStores.join(',') || undefined, format },
        responseType: 'blob',
      });
      const url = URL.createObjectURL(response.data);
      const link = document.createElement('a');
      link.href = url;
      link.download = `${type}.${format === 'excel' ? 'xls' : format}`;
      link.click();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
    } catch (exportError) {
      const status = (exportError as { response?: { status?: number } })?.response?.status;
      setExportError(status === 403 ? 'You do not have permission to export this report.' : 'Could not export this report. Please retry.');
    }
  };

  const toggleSort = (section: string, key: string) => {
    setSort((current) =>
      current && current.section === section && current.key === key
        ? { section, key, dir: current.dir === 'asc' ? 'desc' : 'asc' }
        : { section, key, dir: 'asc' },
    );
  };

  const chartData = useMemo<ChartPoint[]>(() => {
    if (type === 'store-comparison' && objectArrays[0]?.rows.length) {
      return objectArrays[0].rows.slice(0, 12).map((row) => ({
        name: `${String(row.shop_name ?? row.shop_id).slice(0, 18)} (${String(row.currency ?? '')})`,
        net: round(Number(row.net_sales ?? 0)),
        returns: round(Number(row.returns ?? 0)),
      }));
    }
    if (type === 'daily-sales' && objectArrays[0]?.rows.length) {
      return [...objectArrays[0].rows]
        .sort((a, b) => String(a.day).localeCompare(String(b.day)))
        .slice(0, 60)
        .map((row) => ({ name: String(row.day ?? '').slice(0, 10), net: round(Number(row.net_sales ?? 0)), returns: round(Number(row.returns ?? 0)) }));
    }
    if ((type === 'product-sales' || type === 'category-sales' || type === 'template-sales' || type === 'product-performance') && objectArrays[0]?.rows.length) {
      const rowsForChart = objectArrays[0].rows.slice(0, 10);
      if (type === 'product-performance') {
        return rowsForChart.map((row) => ({ name: String(row.name ?? row.productCode ?? '').slice(0, 20), net: round(Number(row.profit ?? 0)) }));
      }
      return rowsForChart.map((row) => ({ name: String(row.dimension ?? row.name ?? '').slice(0, 20), net: round(Number(row.net_sales ?? row.profit ?? 0)), returns: round(Number(row.returns_value ?? 0)) }));
    }
    if ((type === 'customer-outstanding' || type === 'supplier-outstanding') && objectArrays[0]?.rows.length) {
      return objectArrays[0].rows
        .slice(0, 10)
        .map((row) => ({ name: String(row.customer_name ?? row.supplier_name ?? '').slice(0, 22), net: round(Number(row.outstanding ?? 0)) }));
    }
    if (type === 'consolidated-dashboard') {
      if (objectArrays[0]?.name === 'trend') {
        return objectArrays[0].rows
          .sort((a, b) => String(a.day).localeCompare(String(b.day)))
          .map((row) => ({ name: String(row.day ?? '').slice(5, 10), net: round(Number(row.net_sales ?? 0)), returns: round(Number(row.returns_value ?? 0)) }));
      }
    }
    if (type === 'gst-summary' && Array.isArray(data.byRate)) {
      return (data.byRate as Record<string, unknown>[]).map((row) => ({ name: `${String(row.rate ?? 0)}%`, net: round(Number(row.tax ?? 0)), returns: round(Number(row.taxable ?? 0)) }));
    }
    return [];
  }, [type, objectArrays, data.byRate]);

  const series = seriesLabels(type);

  const kpiCards = useMemo(() => {
    if (type !== 'consolidated-dashboard' || !Array.isArray(data.currencyTotals)) return [];
    const cards: { label: string; value: string }[] = [];
    // A company with no invoices in the range still sees its sales KPIs, at zero.
    const currencyTotals = (data.currencyTotals as Record<string, unknown>[]).length
      ? (data.currencyTotals as Record<string, unknown>[])
      : [{ currency: 'INR' }];
    for (const totals of currencyTotals) {
      cards.push(
        { label: `Invoices (${totals.currency})`, value: String(totals.transactions ?? 0) },
        { label: `Net sales (${totals.currency})`, value: currencyLabel(Number(totals.net_sales ?? 0)) },
        { label: `Returns (${totals.currency})`, value: currencyLabel(Number(totals.returns ?? 0)) },
        { label: `Purchasing (${totals.currency})`, value: currencyLabel(Number(totals.purchasing ?? 0)) },
      );
    }
    if (Array.isArray(data.inventoryValuation)) {
      let total = 0;
      for (const row of data.inventoryValuation as Record<string, unknown>[]) total += Number(row.valuation ?? 0);
      cards.push({ label: 'Inventory valuation (all stores)', value: currencyLabel(round(total)) });
    }
    for (const group of [['customerOutstanding', 'Customer outstanding'], ['supplierOutstanding', 'Supplier outstanding']] as const) {
      const sections = data[group[0]];
      if (Array.isArray(sections)) {
        let total = 0;
        for (const row of sections as Record<string, unknown>[]) total += Number(row.outstanding ?? 0);
        cards.push({ label: group[1], value: currencyLabel(round(total)) });
      }
    }
    if (Array.isArray(data.cashSummary)) {
      let variance = 0;
      for (const row of data.cashSummary as Record<string, unknown>[]) variance += Number(row.variance ?? 0);
      cards.push({ label: 'Closing cash variance', value: currencyLabel(round(variance)) });
    }
    return cards;
  }, [type, data]);

  return <AppLayout active="Enterprise reports"><div className="space-y-6">
    <PageHeader title="Enterprise reports" description="One governed view across sales, stock, purchasing and stores.">
      {canExport && <>
        <Button variant="outline" onClick={() => void download('csv')}><Download className="mr-2 h-4 w-4" aria-hidden="true" />CSV</Button>
        <Button variant="outline" onClick={() => void download('excel')}><FileSpreadsheet className="mr-2 h-4 w-4" aria-hidden="true" />Excel</Button>
        <Button variant="outline" onClick={() => void download('pdf')}><FileDown className="mr-2 h-4 w-4" aria-hidden="true" />PDF</Button>
      </>}
    </PageHeader>
    {error && <FormErrorBanner message={error} onRetry={() => void load()} />}
    {exportError && <FormErrorBanner message={exportError} />}
    {type === 'gst-summary' && <AcrossLink module="compliance" to="/compliance/gst/registers">GST registers and returns, GSTR-1 and GSTR-3B (Compliance) →</AcrossLink>}
    <Card>
      <CardContent className="flex flex-wrap items-end gap-3 p-4">
        <label className="grid w-full gap-1 text-sm font-medium sm:w-auto">Report
          <select className={fieldClass} value={type} onChange={(e) => { setType(e.target.value as ReportType); setPage(1); setSort(null); }}>
            {types.map((item) => <option key={item} value={item}>{humanize(item)}</option>)}
          </select>
        </label>
        <label className="grid gap-1 text-sm font-medium">From<input className={fieldClass} type="date" value={from} onChange={(e) => setFrom(e.target.value)} /></label>
        <label className="grid gap-1 text-sm font-medium">To<input className={fieldClass} type="date" value={to} onChange={(e) => setTo(e.target.value)} /></label>
        <div className="grid w-full gap-1 text-sm font-medium sm:w-auto">
          <label htmlFor="enterprise-stores">Stores</label>
          <select id="enterprise-stores" multiple size={Math.min(4, Math.max(2, stores.length))} className="min-w-48 rounded-md border border-input bg-background p-1 text-sm font-normal" value={selectedStores} onChange={(event) => { setSelectedStores(Array.from(event.target.selectedOptions, (option) => option.value)); setPage(1); }} aria-describedby="enterprise-stores-hint">
            {stores.map((store) => <option key={store.id} value={store.id}>{store.shopName}</option>)}
          </select>
          {/* "N selected stores" is asserted by e2e/enterprise-reports-ret12.spec.ts. */}
          <span id="enterprise-stores-hint" className="text-xs font-normal text-muted-foreground">{selectedStores.length ? `${selectedStores.length} selected stores · Ctrl/Cmd-click to change` : 'All authorized stores · Ctrl/Cmd-click to pick several'}</span>
        </div>
        {loading && <p role="status" className="self-center text-xs text-muted-foreground">Loading…</p>}
        <label className="grid gap-1 text-sm">Search
          <Input className="h-10 w-56" type="search" placeholder="Filter rows" value={search} onChange={(e) => setSearch(e.target.value)} />
        </label>
        {PAGINATED.includes(type) && <p className="text-xs text-muted-foreground">Search and sorting apply to the rows on this page; exports include every page.</p>}
      </CardContent>
    </Card>
    {PAGINATED.includes(type) && <div className="flex flex-wrap items-center gap-3 text-sm">
      <Button variant="outline" size="sm" disabled={page === 1 || loading} onClick={() => setPage((value) => value - 1)}>Previous</Button>
      <span>Page {page}{pagination ? ` of about ${Math.max(1, Math.ceil(pagination.totalCount / PAGE_SIZE))}` : ''}</span>
      <Button variant="outline" size="sm" disabled={loading || !hasMore} onClick={() => setPage((value) => value + 1)}>Next</Button>
    </div>}
    {kpiCards.length > 0 && (
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><TrendingUp className="h-5 w-5" aria-hidden="true" />Consolidated KPIs</CardTitle></CardHeader>
        <CardContent>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            {kpiCards.map((card) => (
              <div className="rounded-lg border p-3" key={card.label}>
                <div className="text-xs text-muted-foreground">{card.label}</div>
                <div className="text-xl font-semibold tabular-nums">{card.value}</div>
              </div>
            ))}
          </div>
        </CardContent>
      </Card>
    )}
    {(chartData.length > 0 || (type === 'consolidated-dashboard' && !loading && summary.length === 0 && objectArrays.length === 0)) && chartData.length > 0 && (
      <Card>
        <CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-5 w-5" aria-hidden="true" />Charts</CardTitle></CardHeader>
        <CardContent>
          <div className="h-64">
            {chartData.length > 1 && (type === 'daily-sales' || (type === 'consolidated-dashboard' && chartData.some((point) => /^\d{2}-\d{2}/.test(point.name)))) ? (
              <ResponsiveContainer width="100%" height="100%">
                <LineChart data={chartData}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis dataKey="name" fontSize={11} />
                  <YAxis fontSize={11} tickFormatter={(v: number) => compactLabel(v)} />
                  <ChartTooltip content={<ThemedTooltip formatValue={(v) => currencyLabel(v)} />} />
                  <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                  <Line type="monotone" dataKey="net" name={series.net} stroke={CHART_COLORS[0]} dot={false} />
                  <Line type="monotone" dataKey="returns" name={series.returns} stroke={CHART_COLORS[3]} dot={false} />
                </LineChart>
              </ResponsiveContainer>
            ) : (
              <ResponsiveContainer width="100%" height="100%">
                <BarChart data={chartData} layout="vertical" margin={{ left: 40 }}>
                  <CartesianGrid strokeDasharray="3 3" />
                  <XAxis type="number" fontSize={11} tickFormatter={(v: number) => compactLabel(v)} />
                  <YAxis type="category" dataKey="name" fontSize={11} width={140} />
                  <ChartTooltip content={<ThemedTooltip formatValue={(v) => currencyLabel(v)} />} cursor={{ fill: 'hsl(var(--muted))' }} />
                  <Legend iconType="circle" iconSize={8} wrapperStyle={{ fontSize: 12 }} />
                  <Bar dataKey="net" name={series.net} fill={CHART_COLORS[0]} />
                  {chartData.some((point) => point.returns) && <Bar dataKey="returns" name={series.returns} fill={type === 'gst-summary' ? CHART_COLORS[5] : CHART_COLORS[3]} />}
                </BarChart>
              </ResponsiveContainer>
            )}
          </div>
        </CardContent>
      </Card>
    )}
    {summary.length > 0 && (
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {summary.map(([key, value]) => (
          <div className="rounded-lg border p-3" key={key}>
            <div className="text-xs text-muted-foreground">{humanize(key)}</div>
            <div className="text-xl font-semibold tabular-nums">{String(value)}</div>
          </div>
        ))}
      </div>
    )}
    {objectArrays.map((section) => {
      const columns = visibleColumns(section.rows);
      // Codes (HSN, product codes) look numeric but must not be grouped like amounts.
      const numeric = new Set(columns.filter((key) => !/hsn|code|number|phone|gstin|pin|year|month|period|fy/i.test(key) && numericColumn(section.rows, key)));
      const filtered = filterReportRows(section.rows, search);
      const sorted = sort?.section === section.name ? sortReportRows(filtered, sort.key, sort.dir) : filtered;
      return (
      <Card key={section.name}>
        <CardHeader><CardTitle className="flex items-center gap-2"><BarChart3 className="h-5 w-5" aria-hidden="true" />{humanize(type)} — {sectionLabel(section.name)}</CardTitle></CardHeader>
        <CardContent>
          <div className="overflow-auto">
            <table className="w-full text-sm" aria-label={`${type} ${section.name}`}>
              <thead>
                <tr>{columns.map((key) => {
                  const active = sort?.section === section.name && sort.key === key;
                  return (
                    <th className={`border-b px-3 py-2 ${numeric.has(key) ? 'text-right' : 'text-left'}`} key={key} aria-sort={active ? (sort.dir === 'asc' ? 'ascending' : 'descending') : 'none'}>
                      <button type="button" className="font-medium hover:underline" onClick={() => toggleSort(section.name, key)}>
                        {humanize(key)}{active ? (sort.dir === 'asc' ? ' ▲' : ' ▼') : ''}
                      </button>
                    </th>
                  );
                })}</tr>
              </thead>
              <tbody>
                {sorted.length === 0 && (
                  <tr><td className="px-3 py-4 text-muted-foreground" colSpan={columns.length}>No rows match this search.</td></tr>
                )}
                {sorted.map((row, index) => (
                  <tr key={index} className={row.shop_id ? 'hover:bg-muted' : undefined}>
                    {columns.map((key, columnIndex) => {
                      const label = cellLabel(row[key], numeric.has(key));
                      // Store rows drill down to that store: the first cell is the control.
                      const drill = columnIndex === 0 && typeof row.shop_id === 'string' && row.shop_id;
                      return (
                        <td className={`border-b px-3 py-2 ${numeric.has(key) ? 'text-right tabular-nums' : ''}`} key={key}>
                          {drill ? (
                            <button
                              type="button"
                              className="text-left font-medium text-primary hover:underline focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring"
                              onClick={() => drillDown(row.shop_id)}
                              aria-label={row.shop_name ? `Show only ${String(row.shop_name)}` : `${label}: show only this row's store`}
                            >
                              {label || 'This store'}
                            </button>
                          ) : label}
                        </td>
                      );
                    })}
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          {section.name === 'items' && reconciliationNote !== null && (
            <p className="mt-3 text-xs text-muted-foreground">{reconciliationNote}</p>
          )}
        </CardContent>
      </Card>
      );
    })}
    {objectArrays.length === 0 && !loading && !error && <p className="text-sm text-muted-foreground">No records match this range. Widen the dates or pick other stores.</p>}
  </div></AppLayout>;
}

export default EnterpriseReportsPage;

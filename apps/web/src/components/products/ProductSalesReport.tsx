import { useMemo, useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { FileDown, Loader2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { apiData } from '@/lib/api-data';
import { downloadCsv, toCsv, type CsvColumn } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';
import { formatMoney, formatRegionalDate } from '@/lib/format-money';

export type ProductSaleRow = {
  invoice_number: string;
  invoice_date: string;
  customer: string;
  status: string;
  quantity: number;
  uom: string;
  unit_price: number;
  discount: number;
  taxable_value: number;
  tax: number;
  line_total: number;
};

export type SalesPeriod = 'last30' | 'month' | 'quarter' | 'fy' | 'custom';

const PERIODS: { id: SalesPeriod; label: string }[] = [
  { id: 'last30', label: 'Last 30 days' },
  { id: 'month', label: 'This month' },
  { id: 'quarter', label: 'Last 3 months' },
  { id: 'fy', label: 'This financial year' },
  { id: 'custom', label: 'Custom' },
];

/** yyyy-mm-dd in local time. */
export function isoDay(date: Date) {
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${date.getFullYear()}-${pad(date.getMonth() + 1)}-${pad(date.getDate())}`;
}

/** The first and last day of a preset period, ending today. The financial year starts on 1 April. */
export function periodRange(period: Exclude<SalesPeriod, 'custom'>, today = new Date()): { from: string; to: string } {
  const y = today.getFullYear(), m = today.getMonth(), d = today.getDate();
  const start = period === 'last30' ? new Date(y, m, d - 29)
    : period === 'month' ? new Date(y, m, 1)
      : period === 'quarter' ? new Date(y, m - 2, 1)
        : new Date(m >= 3 ? y : y - 1, 3, 1);
  return { from: isoDay(start), to: isoDay(today) };
}

/** Quantity, value with tax, number of bills and the average price per unit with tax. */
export function salesSummary(rows: ProductSaleRow[]) {
  const quantity = rows.reduce((sum, row) => sum + Number(row.quantity || 0), 0);
  const value = rows.reduce((sum, row) => sum + Number(row.line_total || 0), 0);
  const bills = new Set(rows.map((row) => row.invoice_number)).size;
  return { quantity, value, bills, average: quantity > 0 ? value / quantity : 0 };
}

const CSV_COLUMNS: CsvColumn<ProductSaleRow>[] = [
  { header: 'Date', value: (r) => String(r.invoice_date).slice(0, 10) },
  { header: 'Bill no.', value: (r) => r.invoice_number },
  { header: 'Customer', value: (r) => r.customer },
  { header: 'Quantity', value: (r) => r.quantity },
  { header: 'UOM', value: (r) => r.uom },
  { header: 'Rate', value: (r) => r.unit_price },
  { header: 'Discount', value: (r) => r.discount },
  { header: 'Taxable value', value: (r) => r.taxable_value },
  { header: 'Tax', value: (r) => r.tax },
  { header: 'Total', value: (r) => r.line_total },
];

const qtyText = (n: number) => n.toLocaleString('en-IN', { maximumFractionDigits: 3 });

type Props = {
  product: { id: string; productCode: string; description: string; uom: string } | null;
  open: boolean;
  onOpenChange: (open: boolean) => void;
  shopId?: string;
};

/**
 * One product's sales: every sales-invoice line of it in a period, with totals (quantity sold,
 * sales with tax, bills, average price) and a CSV download. Opened from the product's details.
 */
export function ProductSalesReport({ product, open, onOpenChange, shopId }: Props) {
  const [period, setPeriod] = useState<SalesPeriod>('quarter');
  const [custom, setCustom] = useState(() => periodRange('quarter'));
  const range = period === 'custom' ? custom : periodRange(period);
  const rangeProblem = !range.from || !range.to ? 'Pick both dates.' : range.from > range.to ? 'The start date is after the end date.' : null;

  const query = useQuery({
    queryKey: ['product-sales', product?.id, range.from, range.to, shopId ?? null],
    enabled: open && !!product && !rangeProblem,
    queryFn: async () => {
      const res = await api.get('/reports/sold-items', {
        params: {
          product_id: product!.id,
          date_from: new Date(`${range.from}T00:00:00`).toISOString(),
          date_to: new Date(`${range.to}T23:59:59.999`).toISOString(),
          ...(shopId ? { shop_id: shopId } : {}),
        },
      });
      const payload = apiData(res);
      return (Array.isArray(payload) ? payload : (payload?.data ?? [])) as ProductSaleRow[];
    },
  });
  const rows = useMemo(() => [...(query.data ?? [])].reverse(), [query.data]);
  const summary = useMemo(() => salesSummary(rows), [rows]);

  function download() {
    if (!product || rows.length === 0 || !checkExportAllowed()) return;
    downloadCsv(`sales-${product.productCode}-${range.from}-to-${range.to}.csv`, toCsv([...rows].reverse(), CSV_COLUMNS));
  }

  return <Dialog open={open} onOpenChange={onOpenChange}>
    <DialogContent className="max-h-[88vh] overflow-y-auto sm:max-w-3xl" data-testid="product-sales-report">
      <DialogHeader>
        <DialogTitle>Sales report</DialogTitle>
        <DialogDescription>
          {product ? <>{product.description} <span className="font-mono text-primary">{product.productCode}</span></> : null}
        </DialogDescription>
      </DialogHeader>

      <div className="flex flex-wrap items-end gap-2">
        <div className="flex flex-wrap gap-1.5" role="group" aria-label="Period">
          {PERIODS.map((p) => (
            <Button key={p.id} type="button" size="sm" variant={period === p.id ? 'default' : 'outline'} aria-pressed={period === p.id}
              onClick={() => { if (p.id === 'custom') setCustom(range); setPeriod(p.id); }}>
              {p.label}
            </Button>
          ))}
        </div>
        {period === 'custom' && <div className="flex flex-wrap gap-2">
          <div className="space-y-1">
            <Label htmlFor="sales-from" className="text-xs">From</Label>
            <Input id="sales-from" type="date" className="h-8 w-[150px]" value={custom.from} max={custom.to || undefined} onChange={(e) => setCustom((c) => ({ ...c, from: e.target.value }))} />
          </div>
          <div className="space-y-1">
            <Label htmlFor="sales-to" className="text-xs">To</Label>
            <Input id="sales-to" type="date" className="h-8 w-[150px]" value={custom.to} min={custom.from || undefined} onChange={(e) => setCustom((c) => ({ ...c, to: e.target.value }))} />
          </div>
        </div>}
      </div>
      {rangeProblem
        ? <p className="text-xs text-destructive">{rangeProblem}</p>
        : <p className="text-xs text-muted-foreground">{formatRegionalDate(`${range.from}T00:00:00`)} to {formatRegionalDate(`${range.to}T00:00:00`)}</p>}

      <dl className="grid grid-cols-2 gap-3 sm:grid-cols-4" data-testid="product-sales-summary">
        {[
          { label: 'Quantity sold', value: `${qtyText(summary.quantity)} ${product?.uom ?? ''}`.trim() },
          { label: 'Sales (with GST)', value: formatMoney(summary.value) },
          { label: 'Bills', value: String(summary.bills) },
          { label: 'Average price', value: summary.quantity > 0 ? formatMoney(summary.average) : '-' },
        ].map((tile) => <div key={tile.label} className="rounded-lg border border-border bg-muted/40 px-3 py-2">
          <dt className="text-xs text-muted-foreground">{tile.label}</dt>
          <dd className="mt-0.5 text-base font-semibold tabular-nums text-foreground">{query.isLoading ? '…' : tile.value}</dd>
        </div>)}
      </dl>

      <div className="rounded-lg border border-border">
        {query.isLoading ? (
          <div className="flex items-center justify-center gap-2 py-10 text-sm text-muted-foreground"><Loader2 className="h-4 w-4 animate-spin" /> Loading sales…</div>
        ) : query.isError ? (
          <div className="py-10 text-center text-sm text-destructive">Could not load the sales. <button type="button" className="underline" onClick={() => query.refetch()}>Try again</button></div>
        ) : rows.length === 0 ? (
          <div className="py-10 text-center text-sm text-muted-foreground">No sales of this product in this period.</div>
        ) : (
          <div className="max-h-[42vh] overflow-auto">
            <table className="w-full text-sm">
              <thead className="sticky top-0 bg-muted text-xs text-muted-foreground">
                <tr>
                  <th className="px-3 py-2 text-left font-medium">Date</th>
                  <th className="px-3 py-2 text-left font-medium">Bill no.</th>
                  <th className="px-3 py-2 text-left font-medium">Customer</th>
                  <th className="px-3 py-2 text-right font-medium">Qty</th>
                  <th className="px-3 py-2 text-right font-medium">Rate</th>
                  <th className="px-3 py-2 text-right font-medium">Total</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row, index) => <tr key={`${row.invoice_number}-${index}`} className="border-t border-border">
                  <td className="whitespace-nowrap px-3 py-2">{formatRegionalDate(row.invoice_date)}</td>
                  <td className="whitespace-nowrap px-3 py-2 font-mono text-xs">{row.invoice_number}</td>
                  <td className="max-w-[220px] truncate px-3 py-2" title={row.customer}>{row.customer || '-'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{qtyText(Number(row.quantity))}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(Number(row.unit_price))}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{formatMoney(Number(row.line_total))}</td>
                </tr>)}
              </tbody>
            </table>
          </div>
        )}
      </div>

      <div className="flex justify-end">
        <Button variant="outline" size="sm" onClick={download} disabled={rows.length === 0}>
          <FileDown className="mr-2 h-4 w-4" /> Download CSV
        </Button>
      </div>
    </DialogContent>
  </Dialog>;
}

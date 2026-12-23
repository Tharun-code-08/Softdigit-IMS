import { useDeferredValue, useState } from 'react';
import { Link } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DataTablePagination } from '@/components/shared/data-table-pagination';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { type PriceUpdate, usePriceUpdates } from '@/hooks/use-price-updates';
import { cn } from '@/lib/cn';
import { formatMoney } from '@/lib/format-money';

type Range = 'today' | 'week' | 'month' | 'all' | 'custom';
const RANGES: { id: Range; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: 'all', label: 'All' },
  { id: 'custom', label: 'Custom dates' },
];
const LIMIT = 50;

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function rangeDates(range: Range, now = new Date()): { from: string; to: string } {
  const to = iso(now);
  if (range === 'today') return { from: to, to };
  if (range === 'week') return { from: iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), to };
  if (range === 'month') return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to };
  return { from: '', to: '' };
}

function Change({ row }: { row: PriceUpdate }) {
  const diff = row.newPrice - row.oldPrice;
  const percent = row.oldPrice > 0 ? ` (${Math.abs((diff / row.oldPrice) * 100).toFixed(1)}%)` : '';
  return (
    <span className={cn('font-medium tabular-nums', diff > 0 ? 'text-rose-700 dark:text-rose-400' : 'text-emerald-700 dark:text-emerald-400')}>
      {diff > 0 ? '▲ Up' : '▼ Down'} {formatMoney(Math.abs(diff))}
      {percent}
    </span>
  );
}

/** Guest house template: confirmed purchase orders whose rate differed from the product's price, by date. */
export function PriceUpdatesPage() {
  const [range, setRange] = useState<Range>('month');
  const [dates, setDates] = useState(() => rangeDates('month'));
  const [direction, setDirection] = useState<'' | 'up' | 'down'>('');
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const badDates = Boolean(dates.from && dates.to && dates.from > dates.to);
  const list = usePriceUpdates({ ...dates, direction, search: useDeferredValue(search), page, limit: LIMIT }, !badDates);
  const rows = badDates ? [] : (list.data?.data ?? []);
  const meta = list.data?.meta;

  const pick = (next: Range) => {
    setRange(next);
    // Custom starts from the dates already showing.
    if (next !== 'custom') setDates(rangeDates(next));
    setPage(1);
  };
  const setDate = (key: 'from' | 'to', value: string) => {
    setDates((current) => ({ ...current, [key]: value }));
    setPage(1);
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Price updates" description="Purchase orders whose rate was different from the product's price. Product prices are not changed." />
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap gap-2" role="group" aria-label="Dates">
              {RANGES.map((r) => (
                <Button key={r.id} type="button" size="sm" variant={range === r.id ? 'default' : 'outline'} aria-pressed={range === r.id} onClick={() => pick(r.id)}>
                  {r.label}
                </Button>
              ))}
            </div>
            {range === 'custom' ? (
              <div className="flex flex-wrap gap-3 max-md:grid max-md:grid-cols-2">
                <div className="space-y-1">
                  <Label htmlFor="price-from">From</Label>
                  <Input id="price-from" type="date" className="w-44 max-md:w-full" value={dates.from} max={dates.to || undefined} onChange={(e) => setDate('from', e.target.value)} />
                </div>
                <div className="space-y-1">
                  <Label htmlFor="price-to">To</Label>
                  <Input id="price-to" type="date" className="w-44 max-md:w-full" value={dates.to} min={dates.from || undefined} onChange={(e) => setDate('to', e.target.value)} />
                </div>
              </div>
            ) : null}
            {badDates ? <p role="alert" className="text-sm text-destructive">The From date is after the To date.</p> : null}
            <div className="flex items-center gap-2">
              <Input
                aria-label="Search price updates"
                placeholder="Product, supplier or PO number"
                className="w-72 max-md:min-w-0 max-md:flex-1"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
              <select
                aria-label="Change"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm max-md:w-36 max-md:shrink-0"
                value={direction}
                onChange={(e) => {
                  setDirection(e.target.value as '' | 'up' | 'down');
                  setPage(1);
                }}
              >
                <option value="">All changes</option>
                <option value="up">Went up</option>
                <option value="down">Went down</option>
              </select>
            </div>
            {meta && !badDates ? (
              <p className="text-sm text-muted-foreground" data-testid="price-summary">
                {meta.increased} went up, {meta.decreased} went down
              </p>
            ) : null}
            <div className="overflow-x-auto">
              <table className="w-full min-w-[48rem] text-sm" data-testid="price-updates">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Date</th>
                    <th className="py-2 pr-3 font-medium" data-mobile-cell="title">Product</th>
                    <th className="py-2 pr-3 text-right font-medium">Old price</th>
                    <th className="py-2 pr-3 text-right font-medium">New price</th>
                    <th className="py-2 pr-3 font-medium">Change</th>
                    <th className="py-2 pr-3 font-medium">Supplier</th>
                    <th className="py-2 font-medium">Purchase order</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t">
                      <td className="py-2 pr-3 whitespace-nowrap">{day(row.changedOn)}</td>
                      <td className="py-2 pr-3">
                        <span className="font-medium">{row.product.description}</span> <span className="font-mono text-xs text-muted-foreground">{row.product.productCode}</span>
                      </td>
                      <td className="py-2 pr-3 text-right tabular-nums">{row.oldPrice > 0 ? formatMoney(row.oldPrice) : 'Not set'}</td>
                      <td className="py-2 pr-3 text-right tabular-nums">
                        {formatMoney(row.newPrice)} <span className="text-xs text-muted-foreground">/ {row.product.uom}</span>
                      </td>
                      <td className="py-2 pr-3 whitespace-nowrap">
                        <Change row={row} />
                      </td>
                      <td className="py-2 pr-3">{row.purchaseOrder.supplier}</td>
                      <td className="py-2">
                        <Link className="text-primary underline" to={`/purchase-orders?record=${row.purchaseOrder.id}`}>
                          {row.purchaseOrder.poNumber}
                        </Link>
                        {row.purchaseOrder.status === 'CANCELLED' ? <span className="ml-1 text-xs text-muted-foreground">(cancelled)</span> : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {list.isError ? <p className="py-6 text-center text-sm text-destructive">Could not load price updates.</p> : null}
              {list.isLoading && !badDates ? <p className="py-6 text-center text-sm text-muted-foreground">Loading…</p> : null}
              {list.data && !badDates && !rows.length ? (
                <p className="py-8 text-center text-sm text-muted-foreground">No price changes for these filters. A change is saved when you confirm a purchase order at a different rate.</p>
              ) : null}
            </div>
            {meta && meta.totalPages > 1 && !badDates ? <DataTablePagination page={page} totalPages={meta.totalPages} total={meta.total} limit={LIMIT} onPageChange={setPage} /> : null}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

export default PriceUpdatesPage;

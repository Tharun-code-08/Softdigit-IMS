import { type ReactNode, useDeferredValue, useState } from 'react';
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
import { formatRate } from '@/lib/format-money';

type Range = 'today' | 'week' | 'month' | 'all' | 'custom';
const RANGES: { id: Range; label: string }[] = [
  { id: 'today', label: 'Today' },
  { id: 'week', label: 'Last 7 days' },
  { id: 'month', label: 'This month' },
  { id: 'all', label: 'All' },
  { id: 'custom', label: 'Custom dates' },
];

const iso = (d: Date) => `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`;
const day = (value: string) => new Date(`${value}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

function rangeDates(range: Range, now = new Date()): { from: string; to: string } {
  const to = iso(now);
  if (range === 'today') return { from: to, to };
  if (range === 'week') return { from: iso(new Date(now.getFullYear(), now.getMonth(), now.getDate() - 6)), to };
  if (range === 'month') return { from: iso(new Date(now.getFullYear(), now.getMonth(), 1)), to };
  return { from: '', to: '' };
}

const amount = (value: number | null) => (value === null ? '—' : value.toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 }));

/** Highlights a rise in red and a fall in green. */
function Pill({ up, children }: { up: boolean; children: ReactNode }) {
  return (
    <span
      className={cn(
        'inline-block whitespace-nowrap rounded-md px-2 py-0.5 text-xs font-semibold tabular-nums',
        up ? 'bg-rose-100 text-rose-800 dark:bg-rose-500/20 dark:text-rose-300' : 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/20 dark:text-emerald-300',
      )}
    >
      {children}
    </span>
  );
}

function RateChange({ row }: { row: PriceUpdate }) {
  const diff = row.newPrice - row.oldPrice;
  const percent = row.oldPrice > 0 ? ` (${Math.abs((diff / row.oldPrice) * 100).toFixed(1)}%)` : '';
  return (
    <Pill up={diff > 0}>
      <span aria-hidden="true">{diff > 0 ? '▲' : '▼'}</span>
      <span className="sr-only">{diff > 0 ? 'Up' : 'Down'}</span> {formatRate(Math.abs(diff))}
      {percent}
    </Pill>
  );
}

/** Guest house template: confirmed purchase orders whose rate differed from the product's price, by date. */
export function PriceUpdatesPage() {
  const [range, setRange] = useState<Range>('month');
  const [dates, setDates] = useState(() => rangeDates('month'));
  const [direction, setDirection] = useState<'' | 'up' | 'down'>('');
  const [search, setSearch] = useState('');
  const [sort, setSort] = useState<'newest' | 'change'>('change');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(20);
  const badDates = Boolean(dates.from && dates.to && dates.from > dates.to);
  const list = usePriceUpdates({ ...dates, direction, sort, search: useDeferredValue(search), page, limit }, !badDates);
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
            <div className="flex flex-wrap items-center gap-2">
              <Input
                aria-label="Search price updates"
                placeholder="Product, supplier or PO number"
                className="w-72 max-md:w-full"
                value={search}
                onChange={(e) => {
                  setSearch(e.target.value);
                  setPage(1);
                }}
              />
              <select
                aria-label="Change"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm max-md:min-w-0 max-md:flex-1"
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
              <select
                aria-label="Sort"
                className="h-9 rounded-md border border-input bg-background px-2 text-sm max-md:min-w-0 max-md:flex-1"
                value={sort}
                onChange={(e) => {
                  setSort(e.target.value as 'newest' | 'change');
                  setPage(1);
                }}
              >
                <option value="change">Biggest increase first</option>
                <option value="newest">Newest first</option>
              </select>
            </div>
            {meta && !badDates ? (
              <p className="text-sm text-muted-foreground" data-testid="price-summary">
                {meta.increased} went up, {meta.decreased} went down
              </p>
            ) : null}
            <div className="overflow-x-auto max-md:overflow-visible">
              <table className="w-full min-w-[60rem] text-sm max-md:min-w-0" data-testid="price-updates">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 pr-3 font-medium">Code</th>
                    <th className="py-2 pr-3 font-medium" data-mobile-cell="title">Product</th>
                    <th className="py-2 pr-3 text-right font-medium">Qty</th>
                    <th className="py-2 pr-3 text-right font-medium">Old rate</th>
                    <th className="py-2 pr-3 text-right font-medium">New rate</th>
                    <th className="py-2 pr-3 font-medium">Change</th>
                    <th className="py-2 pr-3 text-right font-medium">Old value</th>
                    <th className="py-2 pr-3 text-right font-medium">New value</th>
                    <th className="py-2 pr-3 text-right font-medium">Value change</th>
                    <th className="py-2 font-medium">Order</th>
                  </tr>
                </thead>
                <tbody>
                  {rows.map((row) => (
                    <tr key={row.id} className="border-t align-top hover:bg-muted/40">
                      <td className="whitespace-nowrap py-2.5 pr-3 font-mono text-xs text-muted-foreground">{row.product.productCode}</td>
                      <td className="min-w-40 py-2.5 pr-3 font-medium">{row.product.description}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">
                        {row.quantity === null ? '—' : `${row.quantity.toLocaleString('en-IN', { maximumFractionDigits: 4 })} ${row.product.uom.toLowerCase()}`}
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-muted-foreground">{row.oldPrice > 0 ? formatRate(row.oldPrice) : 'Not set'}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right font-medium tabular-nums">{formatRate(row.newPrice)}</td>
                      <td className="py-2.5 pr-3">
                        <RateChange row={row} />
                      </td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums text-muted-foreground">{amount(row.oldValue)}</td>
                      <td className="whitespace-nowrap py-2.5 pr-3 text-right tabular-nums">{amount(row.newValue)}</td>
                      <td className="py-2.5 pr-3 text-right">
                        {row.valueChange === null ? '—' : <Pill up={row.newPrice > row.oldPrice}>{`${row.valueChange > 0 ? '+' : row.valueChange < 0 ? '−' : ''}${amount(Math.abs(row.valueChange))}`}</Pill>}
                      </td>
                      <td className="py-2.5">
                        <div className="min-w-36 text-xs text-muted-foreground max-md:min-w-0">
                          <Link className="text-sm text-primary underline" to={`/purchase-orders?record=${row.purchaseOrder.id}`}>
                            {row.purchaseOrder.poNumber}
                          </Link>
                          {row.purchaseOrder.status === 'CANCELLED' ? ' (cancelled)' : null}
                          <span className="block">{day(row.changedOn)}</span>
                          <span className="block">{row.purchaseOrder.supplier}</span>
                        </div>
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
            {meta && meta.total > 0 && !badDates ? (
              <DataTablePagination
                page={page}
                totalPages={meta.totalPages}
                total={meta.total}
                limit={limit}
                onPageChange={setPage}
                onLimitChange={(next) => {
                  setLimit(next);
                  setPage(1);
                }}
              />
            ) : null}
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

export default PriceUpdatesPage;

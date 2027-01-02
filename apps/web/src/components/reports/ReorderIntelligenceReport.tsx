import { Fragment, useState } from 'react';
import { getUrgencyIcon, getUrgencyLabel, type ReorderItem } from '@/api/reports';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { ChevronDown } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useReorderIntelligence } from '@/hooks/use-reports';
import { cn } from '@/lib/cn';
import { getRegionalFormat } from '@/lib/regional-format';
import { ReportBody, ReportError, ReportPager, TabKpiCard, usePageFor } from './report-parts';

interface Props {
  shopId: string;
  /** The period picked on the Reports page (sales history used for the forecast). */
  dateFrom?: string;
  dateTo?: string;
}

type SortBy = 'urgency' | 'daysLeft' | 'avgSalesPerDay';

const URGENCY_VARIANT: Record<ReorderItem['urgency'], 'destructive' | 'warning' | 'success'> = {
  HIGH: 'destructive',
  MEDIUM: 'warning',
  LOW: 'success',
};

const daysLabel = (days: number) => (days === 999 ? '∞' : String(days));

function CalculationDetails({ item }: { item: ReorderItem }) {
  const c = item.calculation;
  // Older servers did not send the period; they averaged over 30 days.
  const days = c.periodDays ?? 30;
  return (
    <div className="space-y-3">
      <div className="grid grid-cols-2 gap-3 text-sm md:grid-cols-4">
        <div className="rounded-md border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Sales in the period ({days} days)</p>
          <p className="text-lg font-semibold tabular-nums">{c.salesLast30Days}</p>
        </div>
        <div className="rounded-md border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Average daily sales</p>
          <p className="text-lg font-semibold tabular-nums">{c.avgSalesPerDay}</p>
          <p className="text-xs text-muted-foreground">{c.salesLast30Days} ÷ {days}</p>
        </div>
        <div className="rounded-md border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Current stock</p>
          <p className="text-lg font-semibold tabular-nums">{c.currentStock}</p>
        </div>
        <div className="rounded-md border border-border bg-card p-3">
          <p className="text-xs text-muted-foreground">Days remaining</p>
          <p className="text-lg font-semibold tabular-nums">{daysLabel(c.daysRemaining)}</p>
          <p className="text-xs text-muted-foreground">{c.currentStock} ÷ {c.avgSalesPerDay}</p>
        </div>
      </div>
      <div className="rounded-md border border-border bg-card p-3">
        <p className="mb-1 text-sm font-medium">How the order quantity is worked out</p>
        <p className="text-xs text-muted-foreground">
          Enough for the lead time ({c.leadTimeDays} days), a safety margin ({c.safetyStockDays} days) and {c.targetSupplyDays} days of sales, and never below the minimum stock level.
        </p>
        {/* The server's sentence states the same sum its calculation uses, including the top-up-to-minimum case. */}
        <p className="mt-2 rounded bg-muted p-2 font-mono text-xs">
          {c.reasoning}
          <br />
          <span className="font-semibold">{c.suggestedOrderQty}</span> units to order
        </p>
      </div>
    </div>
  );
}

export default function ReorderIntelligenceReport({ shopId, dateFrom, dateTo }: Props) {
  const [sortBy, setSortBy] = useState<SortBy>('urgency');
  const [page, setPage] = usePageFor({ shopId, dateFrom, dateTo, sortBy });
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = useReorderIntelligence({ shopId, dateFrom, dateTo, sortBy, page, limit: 50 });
  const { data, isLoading } = query;
  const locale = getRegionalFormat().locale;
  const summary = data?.summary;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-6 rounded-xl border border-border bg-card p-4 max-md:gap-3 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:[&_[role=combobox]]:w-full max-md:[&>.space-y-2]:w-full print:hidden">
        <div className="space-y-2">
          <Label htmlFor="reorder-sort">Sort by</Label>
          <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortBy)}>
            <SelectTrigger id="reorder-sort" className="h-9 w-[240px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="urgency">Urgency (high to low)</SelectItem>
              <SelectItem value="daysLeft">Days remaining (low to high)</SelectItem>
              <SelectItem value="avgSalesPerDay">Sales speed (high to low)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {query.isError ? (
        <ReportError query={query} what="reorder report" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4">
            <TabKpiCard
              label="Urgent"
              loading={isLoading}
              value={(summary?.urgent.count ?? 0).toLocaleString(locale)}
              hint={summary ? `Order ${summary.urgent.totalOrderQty.toLocaleString(locale)} units` : undefined}
            />
            <TabKpiCard
              label="Warning"
              loading={isLoading}
              value={(summary?.warning.count ?? 0).toLocaleString(locale)}
              hint={summary ? `Order ${summary.warning.totalOrderQty.toLocaleString(locale)} units` : undefined}
            />
            <TabKpiCard label="Healthy" loading={isLoading} value={(summary?.normal.count ?? 0).toLocaleString(locale)} hint="Stock is fine" />
            <TabKpiCard label="Products" loading={isLoading} value={(summary?.totalProducts ?? 0).toLocaleString(locale)} hint="In this store" />
          </div>

          {isLoading || !data ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : (
            <>
              <Table data-mobile="scroll">
                <TableHeader>
                  <TableRow>
                    <TableHead>Product</TableHead>
                    <TableHead>Category</TableHead>
                    <TableHead className="text-right">Current stock</TableHead>
                    <TableHead className="text-right" title="Still to come on purchase orders of the last 90 days">On the way</TableHead>
                    <TableHead className="text-right">Daily sales</TableHead>
                    <TableHead className="text-right">Days left</TableHead>
                    <TableHead className="text-right">Order qty</TableHead>
                    <TableHead>Urgency</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                        Nothing to reorder: every product has healthy stock.
                      </TableCell>
                    </TableRow>
                  ) : (
                    data.items.map((item, index) => {
                      const open = expanded === item.productId;
                      const detailsId = `reorder-calc-${index}`;
                      return (
                        <Fragment key={`${item.productId}-${index}`}>
                          <TableRow onOpen={() => setExpanded(open ? null : item.productId)}>
                            <TableCell>
                              <div className="font-medium">{item.productCode}</div>
                              <div className="text-xs text-muted-foreground">{item.name}</div>
                            </TableCell>
                            <TableCell className="text-muted-foreground">{item.category}</TableCell>
                            <TableCell className="text-right tabular-nums">
                              {item.currentStock.toLocaleString(locale)}
                              {item.minStockLevel > 0 && (
                                <div className="text-xs text-muted-foreground">Min {item.minStockLevel.toLocaleString(locale)}</div>
                              )}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {item.onOrder?.toLocaleString(locale) ?? '—'}
                              {!!item.onDraftOrder && <div className="text-xs text-muted-foreground">{item.onDraftOrder.toLocaleString(locale)} on a draft order</div>}
                              {!!item.requested && <div className="text-xs text-muted-foreground">{item.requested.toLocaleString(locale)} asked for</div>}
                            </TableCell>
                            <TableCell className="text-right tabular-nums">
                              {item.avgSalesPerDay}
                              <div className="text-xs text-muted-foreground">{item.salesLast30Days} in {item.calculation.periodDays ?? 30} days</div>
                            </TableCell>
                            <TableCell className="text-right font-medium tabular-nums">
                              {daysLabel(item.daysRemaining)}
                              <div
                                className={cn(
                                  'text-xs font-normal',
                                  item.daysRemaining < 7
                                    ? 'text-rose-600 dark:text-rose-400'
                                    : item.daysRemaining < 14
                                      ? 'text-amber-600 dark:text-amber-400'
                                      : 'text-emerald-600 dark:text-emerald-400',
                                )}
                              >
                                {item.daysRemaining < 7 ? 'Critical' : item.daysRemaining < 14 ? 'Soon' : 'Healthy'}
                              </div>
                            </TableCell>
                            <TableCell className="text-right">
                              <span className="inline-flex items-center gap-1">
                                <span className="font-semibold tabular-nums">{item.suggestedOrderQty.toLocaleString(locale)}</span>
                                <Button
                                  type="button"
                                  variant="ghost"
                                  size="icon"
                                  className="h-7 w-7"
                                  aria-expanded={open}
                                  aria-controls={open ? detailsId : undefined}
                                  aria-label={`${open ? 'Hide' : 'Show'} how the order quantity for ${item.productCode} is worked out`}
                                  onClick={() => setExpanded(open ? null : item.productId)}
                                >
                                  <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                                </Button>
                              </span>
                            </TableCell>
                            <TableCell>
                              <Badge variant={URGENCY_VARIANT[item.urgency] ?? 'secondary'} className="gap-1">
                                <span aria-hidden="true">{getUrgencyIcon(item.urgency)}</span>
                                {getUrgencyLabel(item.urgency)}
                              </Badge>
                            </TableCell>
                          </TableRow>
                          {open && (
                            <TableRow className="bg-muted/40 hover:bg-muted/40">
                              <TableCell id={detailsId} colSpan={8}>
                                <CalculationDetails item={item} />
                              </TableCell>
                            </TableRow>
                          )}
                        </Fragment>
                      );
                    })
                  )}
                </TableBody>
              </Table>
              <ReportPager pagination={data.pagination} onPage={setPage} disabled={query.isFetching} />
            </>
          )}
        </ReportBody>
      )}
    </div>
  );
}

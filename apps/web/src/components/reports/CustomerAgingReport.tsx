import { Fragment, useState } from 'react';
import { getRiskIcon, getRiskLabel, type CustomerAgingItem } from '@/api/reports';
import { Button } from '@/components/ui/button';
import { ChevronDown } from '@/components/ui/icons';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Amount } from '@/components/shared/amount';
import { useCustomerAging } from '@/hooks/use-reports';
import { cn } from '@/lib/cn';
import { formatMoney, formatRegionalDate } from '@/lib/format-money';
import { getRegionalFormat } from '@/lib/regional-format';
import { ReportBody, ReportError, ReportPager, TabKpiCard, usePageFor } from './report-parts';

interface Props {
  shopId?: string;
}

type SortBy = 'totalOutstanding' | 'overdueAmount' | 'riskScore';

const RISK_TONE: Record<CustomerAgingItem['riskScore'], string> = {
  CRITICAL: 'text-rose-600 dark:text-rose-400',
  HIGH: 'text-orange-600 dark:text-orange-400',
  MEDIUM: 'text-amber-600 dark:text-amber-400',
  GREEN: 'text-emerald-600 dark:text-emerald-400',
};

/** Customer balances by how overdue they are (documents-based aging; also shown on the Aging page). */
export default function CustomerAgingReport({ shopId }: Props) {
  const [sortBy, setSortBy] = useState<SortBy>('riskScore');
  const [showOverdueOnly, setShowOverdueOnly] = useState(false);
  const [page, setPage] = usePageFor({ shopId, sortBy, showOverdueOnly });
  const [expanded, setExpanded] = useState<string | null>(null);
  const query = useCustomerAging({ shopId, sortBy, showOverdueOnly: showOverdueOnly || undefined, page, limit: 50 });
  const { data, isLoading } = query;
  const locale = getRegionalFormat().locale;
  const summary = data?.summary;
  const overduePct = summary && summary.totalOutstanding > 0 ? (summary.totalOverdue / summary.totalOutstanding) * 100 : 0;

  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground max-md:sr-only">Outstanding payments by age bracket.</p>

      <div className="flex flex-wrap items-end gap-6 rounded-xl border border-border bg-card p-4 max-md:gap-2 max-md:border-0 max-md:bg-transparent max-md:p-0 print:hidden">
        <div className="space-y-2 max-md:w-full max-md:space-y-1">
          <Label htmlFor="customer-aging-sort">Sort by</Label>
          <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortBy)}>
            <SelectTrigger id="customer-aging-sort" className="h-9 w-[240px] max-md:w-full">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="riskScore">Risk level (high to low)</SelectItem>
              <SelectItem value="overdueAmount">Overdue amount (high to low)</SelectItem>
              <SelectItem value="totalOutstanding">Total outstanding (high to low)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch id="customer-aging-overdue-only" checked={showOverdueOnly} onCheckedChange={setShowOverdueOnly} />
          <Label htmlFor="customer-aging-overdue-only">Show overdue only</Label>
        </div>
      </div>

      {query.isError ? (
        <ReportError query={query} what="customer aging report" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="m-kpi-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-5 max-md:[&_p:first-child]:normal-case max-md:[&_p:first-child]:tracking-normal max-md:[&_p:nth-child(2)]:mt-1 max-md:[&_p:nth-child(2)]:text-xl max-md:[&_p:nth-child(2)]:[overflow-wrap:anywhere] max-md:[&_.p-4]:p-3">
            <TabKpiCard label="Customers" loading={isLoading} value={(summary?.totalCustomers ?? 0).toLocaleString(locale)} />
            <TabKpiCard label="Outstanding" loading={isLoading} value={formatMoney(summary?.totalOutstanding ?? 0)} />
            <TabKpiCard
              label="Overdue"
              loading={isLoading}
              value={formatMoney(summary?.totalOverdue ?? 0)}
              valueClassName={(summary?.totalOverdue ?? 0) > 0 ? 'text-destructive' : undefined}
              hint={`${overduePct.toFixed(0)}% of total`}
            />
            <TabKpiCard label="Overdue customers" loading={isLoading} value={(summary?.overdueCustomers ?? 0).toLocaleString(locale)} />
            <TabKpiCard label="Average collection days" loading={isLoading} value={summary?.avgCollectionDays ?? 0} />
          </div>

          {isLoading || !data ? (
            <div className="space-y-3">
              {Array.from({ length: 5 }).map((_, i) => <Skeleton key={i} className="h-10 w-full" />)}
            </div>
          ) : (
            <>
              <Table className="m-corner-foot">
                <TableHeader>
                  <TableRow>
                    <TableHead>Customer</TableHead>
                    <TableHead className="text-right">0–30 days</TableHead>
                    <TableHead className="text-right">31–60 days</TableHead>
                    <TableHead className="text-right">61–90 days</TableHead>
                    <TableHead className="text-right">90+ days</TableHead>
                    <TableHead data-mobile-cell="amount" className="text-right">Total</TableHead>
                    <TableHead className="text-right">Collected %</TableHead>
                    <TableHead data-mobile-cell="status">Risk</TableHead>
                    <TableHead data-mobile-cell="corner" className="w-10"><span className="sr-only">Details</span></TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                        {showOverdueOnly ? 'No customer is overdue.' : 'No customer owes you anything.'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    data.items.map((item, index) => {
                      const open = expanded === item.customerId;
                      const detailsId = `customer-aging-details-${index}`;
                      return (
                        <Fragment key={item.customerId}>
                          <TableRow onOpen={() => setExpanded(open ? null : item.customerId)}>
                            <TableCell className="font-medium">{item.customerName}</TableCell>
                            <TableCell className="text-right"><Amount value={item.agingBuckets.current_0_30} /></TableCell>
                            <TableCell className="text-right"><Amount value={item.agingBuckets.watch_31_60} /></TableCell>
                            <TableCell className="text-right"><Amount value={item.agingBuckets.highRisk_61_90} /></TableCell>
                            <TableCell className="text-right"><Amount value={item.agingBuckets.critical_90plus} className={item.agingBuckets.critical_90plus > 0 ? 'text-destructive' : undefined} /></TableCell>
                            <TableCell className="text-right font-semibold"><Amount value={item.totalOutstanding} /></TableCell>
                            <TableCell className="text-right tabular-nums">{item.collectionPercentage}%</TableCell>
                            <TableCell>
                              <span className={cn('inline-flex items-center gap-1.5 text-sm', RISK_TONE[item.riskScore])}>
                                <span aria-hidden="true">{getRiskIcon(item.riskScore)}</span>
                                {getRiskLabel(item.riskScore)}
                              </span>
                            </TableCell>
                            <TableCell>
                              <Button
                                type="button"
                                variant="ghost"
                                size="icon"
                                className="h-7 w-7"
                                aria-expanded={open}
                                aria-controls={open ? detailsId : undefined}
                                aria-label={`${open ? 'Hide' : 'Show'} details for ${item.customerName}`}
                                onClick={() => setExpanded(open ? null : item.customerId)}
                              >
                                <ChevronDown className={cn('h-4 w-4 transition-transform', open && 'rotate-180')} aria-hidden="true" />
                              </Button>
                            </TableCell>
                          </TableRow>
                          {open && (
                            <TableRow className="bg-muted/40 hover:bg-muted/40">
                              <TableCell id={detailsId} colSpan={9}>
                                <div className="space-y-3">
                                  <div className="grid gap-3 max-md:gap-2 max-md:text-left md:grid-cols-3">
                                    <div className="rounded-md border border-border bg-card p-3">
                                      <p className="text-xs text-muted-foreground">Overdue invoices</p>
                                      <p className="text-lg font-semibold tabular-nums">{item.overdueInvoiceCount}</p>
                                    </div>
                                    <div className="rounded-md border border-border bg-card p-3">
                                      <p className="text-xs text-muted-foreground">Overdue amount</p>
                                      <p className="text-lg font-semibold"><Amount value={item.overdueAmount} /></p>
                                    </div>
                                    <div className="rounded-md border border-border bg-card p-3">
                                      <p className="text-xs text-muted-foreground">Average days to pay</p>
                                      <p className="text-lg font-semibold tabular-nums">{item.avgPaymentDays}</p>
                                    </div>
                                  </div>
                                  {item.actions.length > 0 && (
                                    <div className="rounded-md border border-border bg-card p-3">
                                      <p className="mb-2 text-sm font-medium">Suggested actions</p>
                                      <ul className="list-disc space-y-1 pl-5 text-sm">
                                        {item.actions.map((action, idx) => <li key={idx}>{action}</li>)}
                                      </ul>
                                    </div>
                                  )}
                                  {item.lastTransactionDate && (
                                    <p className="text-xs text-muted-foreground">Last transaction {formatRegionalDate(item.lastTransactionDate)}</p>
                                  )}
                                </div>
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

          {summary && summary.overdueCustomers > 0 && (
            <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 dark:border-rose-500/30 dark:bg-rose-500/10">
              <h3 className="mb-1 text-sm font-semibold text-rose-900 dark:text-rose-300">Needs attention</h3>
              <p className="text-sm text-rose-800 dark:text-rose-300">
                {summary.overdueCustomers} customer(s) owe {formatMoney(summary.totalOverdue)} past due. Follow up for payment.
              </p>
            </div>
          )}
        </ReportBody>
      )}
    </div>
  );
}

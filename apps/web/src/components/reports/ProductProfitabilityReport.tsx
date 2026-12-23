import { useState } from 'react';
import { getProfitRankStars, getRecommendationText, type ProfitabilityItem } from '@/api/reports';
import { Badge } from '@/components/ui/badge';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Amount } from '@/components/shared/amount';
import { useProductProfitability } from '@/hooks/use-reports';
import { formatMoney } from '@/lib/format-money';
import { getRegionalFormat } from '@/lib/regional-format';
import { ReportBody, ReportError, ReportPager, TabKpiCard, usePageFor } from './report-parts';

interface Props {
  shopId?: string;
  /** The period picked on the Reports page (sales in this range). */
  dateFrom?: string;
  dateTo?: string;
}

type SortBy = 'profit' | 'margin' | 'revenue';

const RECOMMENDATION_VARIANT: Record<ProfitabilityItem['recommendation'], 'destructive' | 'warning' | 'secondary' | 'success'> = {
  STOP_SELLING: 'destructive',
  REDUCE_DISCOUNT: 'warning',
  MONITOR: 'secondary',
  PROMOTE: 'success',
};

export default function ProductProfitabilityReport({ shopId, dateFrom, dateTo }: Props) {
  const [sortBy, setSortBy] = useState<SortBy>('profit');
  const [showLossOnly, setShowLossOnly] = useState(false);
  const [page, setPage] = usePageFor({ shopId, dateFrom, dateTo, sortBy, showLossOnly });
  const query = useProductProfitability({ shopId, dateFrom, dateTo, sortBy, showLossOnly: showLossOnly || undefined, page, limit: 50 });
  const { data, isLoading } = query;
  const locale = getRegionalFormat().locale;
  const summary = data?.summary;
  const profitMargin = summary && summary.totalRevenue > 0 ? (summary.totalProfit / summary.totalRevenue) * 100 : 0;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-6 rounded-xl border border-border bg-card p-4 max-md:gap-3 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:[&_[role=combobox]]:w-full max-md:[&>.space-y-2]:w-full print:hidden">
        <div className="space-y-2">
          <Label htmlFor="profitability-sort">Sort by</Label>
          <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortBy)}>
            <SelectTrigger id="profitability-sort" className="h-9 w-[220px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="profit">Profit (high to low)</SelectItem>
              <SelectItem value="margin">Margin % (high to low)</SelectItem>
              <SelectItem value="revenue">Revenue (high to low)</SelectItem>
            </SelectContent>
          </Select>
        </div>
        <div className="flex h-9 items-center gap-2">
          <Switch id="profitability-loss-only" checked={showLossOnly} onCheckedChange={setShowLossOnly} />
          <Label htmlFor="profitability-loss-only">Show loss-makers only</Label>
        </div>
      </div>

      {query.isError ? (
        <ReportError query={query} what="profitability report" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-5">
            <TabKpiCard label="Revenue" loading={isLoading} value={formatMoney(summary?.totalRevenue ?? 0)} />
            <TabKpiCard label="Cost of goods" loading={isLoading} value={formatMoney(summary?.totalCogs ?? 0)} />
            <TabKpiCard
              label="Profit"
              loading={isLoading}
              value={formatMoney(summary?.totalProfit ?? 0)}
              valueClassName={(summary?.totalProfit ?? 0) < 0 ? 'text-destructive' : 'text-emerald-600 dark:text-emerald-400'}
            />
            <TabKpiCard label="Average margin" loading={isLoading} value={`${summary?.avgMargin ?? 0}%`} />
            <TabKpiCard
              label="Loss-making"
              loading={isLoading}
              value={(summary?.lossMakingProducts ?? 0).toLocaleString(locale)}
              valueClassName={(summary?.lossMakingProducts ?? 0) > 0 ? 'text-destructive' : undefined}
              hint={summary?.unprofitableValue ? `${formatMoney(summary.unprofitableValue)} lost` : undefined}
            />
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
                    <TableHead className="text-right">Units sold</TableHead>
                    <TableHead className="text-right">Revenue</TableHead>
                    <TableHead className="text-right">Cost of goods</TableHead>
                    <TableHead className="text-right">Profit</TableHead>
                    <TableHead className="text-right">Margin %</TableHead>
                    <TableHead>Rank</TableHead>
                    <TableHead>Action</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={9} className="py-8 text-center text-muted-foreground">
                        {showLossOnly ? 'No product sold at a loss in this period.' : 'No sales in this period. Try a wider date range.'}
                      </TableCell>
                    </TableRow>
                  ) : (
                    data.items.map((item, index) => (
                      <TableRow key={`${item.productId}-${index}`}>
                        <TableCell>
                          <div className="font-medium">{item.productCode}</div>
                          <div className="text-xs text-muted-foreground">{item.name}</div>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{item.category}</TableCell>
                        <TableCell className="text-right tabular-nums">{item.unitsSold.toLocaleString(locale)}</TableCell>
                        <TableCell className="text-right">
                          <Amount value={item.revenue} />
                          <div className="text-xs text-muted-foreground">@ <Amount value={item.avgSellingPrice} /></div>
                        </TableCell>
                        <TableCell className="text-right">
                          <Amount value={item.cogs} />
                          <div className="text-xs text-muted-foreground">@ <Amount value={item.avgCostPrice} /></div>
                        </TableCell>
                        <TableCell className="text-right font-medium">
                          <Amount value={item.profit} signed className={item.profit >= 0 ? 'text-emerald-600 dark:text-emerald-400' : undefined} />
                        </TableCell>
                        <TableCell className="text-right tabular-nums">{item.marginPercentage}%</TableCell>
                        <TableCell>
                          <span aria-hidden="true">{getProfitRankStars(item.profitRank)}</span>
                          <span className="sr-only">Rank {Math.max(1, Math.min(4, item.profitRank))} of 4</span>
                        </TableCell>
                        <TableCell>
                          <Badge variant={RECOMMENDATION_VARIANT[item.recommendation] ?? 'secondary'}>
                            {getRecommendationText(item.recommendation)}
                          </Badge>
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
              <ReportPager pagination={data.pagination} onPage={setPage} disabled={query.isFetching} />
            </>
          )}

          {summary ? (
            <div className="grid gap-4 md:grid-cols-2">
              {summary.lossMakingProducts > 0 && (
                <div className="rounded-lg border border-rose-200 bg-rose-50 p-4 dark:border-rose-500/30 dark:bg-rose-500/10">
                  <h3 className="mb-1 text-sm font-semibold text-rose-900 dark:text-rose-300">Loss-making products</h3>
                  <p className="text-sm text-rose-800 dark:text-rose-300">
                    {summary.lossMakingProducts} product(s) selling at a loss, {formatMoney(summary.unprofitableValue)} in total.
                    Consider adjusting prices or stopping sales.
                  </p>
                </div>
              )}
              <div className="rounded-lg border border-border bg-muted/40 p-4">
                <h3 className="mb-1 text-sm font-semibold text-foreground">Profitability snapshot</h3>
                <p className="text-sm text-muted-foreground">
                  Overall margin {profitMargin.toFixed(1)}% · profit on every {formatMoney(100)} of sales: {formatMoney(Math.round(profitMargin))}
                </p>
              </div>
            </div>
          ) : null}
        </ReportBody>
      )}
    </div>
  );
}

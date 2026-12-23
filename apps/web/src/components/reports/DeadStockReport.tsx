import { useState } from 'react';
import { getSeverityIcon, getRecommendationLabel, type DeadStockItem } from '@/api/reports';
import { Badge } from '@/components/ui/badge';
import { ChoiceChips } from '@/components/ui/choice-chips';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Skeleton } from '@/components/ui/skeleton';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Amount } from '@/components/shared/amount';
import { useDeadStockReport } from '@/hooks/use-reports';
import { formatMoney } from '@/lib/format-money';
import { humanizeEnum } from '@/lib/labels';
import { getRegionalFormat } from '@/lib/regional-format';
import { ReportBody, ReportError, ReportPager, TabKpiCard, usePageFor } from './report-parts';

interface Props {
  shopId?: string;
}

type SortBy = 'stockValue' | 'daysUnsold';
const DAY_OPTIONS = [
  { value: '30', label: '30 days' },
  { value: '60', label: '60 days' },
  { value: '90', label: '90 days' },
  { value: '180', label: '180 days' },
] as const;
type DayOption = (typeof DAY_OPTIONS)[number]['value'];

const RECOMMENDATION_VARIANT: Record<DeadStockItem['recommendation'], 'destructive' | 'warning' | 'secondary'> = {
  STOP_REORDER: 'destructive',
  OFFER_DISCOUNT: 'warning',
  MONITOR: 'secondary',
};

export default function DeadStockReport({ shopId }: Props) {
  const [daysUnsold, setDaysUnsold] = useState<DayOption>('90');
  const [sortBy, setSortBy] = useState<SortBy>('stockValue');
  const [page, setPage] = usePageFor({ shopId, daysUnsold, sortBy });
  const query = useDeadStockReport({ shopId, daysUnsold: Number(daysUnsold), sortBy, page, limit: 50 });
  const { data, isLoading } = query;
  const locale = getRegionalFormat().locale;

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-6 rounded-xl border border-border bg-card p-4 max-md:gap-3 max-md:border-0 max-md:bg-transparent max-md:p-0 max-md:[&_[role=combobox]]:w-full max-md:[&>.space-y-2]:w-full print:hidden">
        <ChoiceChips
          label="Not sold for"
          name="dead-stock-days"
          options={DAY_OPTIONS}
          value={daysUnsold}
          onChange={(value) => value && setDaysUnsold(value)}
        />
        <div className="space-y-2">
          <Label htmlFor="dead-stock-sort">Sort by</Label>
          <Select value={sortBy} onValueChange={(value) => setSortBy(value as SortBy)}>
            <SelectTrigger id="dead-stock-sort" className="h-9 w-[230px]">
              <SelectValue />
            </SelectTrigger>
            <SelectContent>
              <SelectItem value="stockValue">Stock value (high to low)</SelectItem>
              <SelectItem value="daysUnsold">Days unsold (high to low)</SelectItem>
            </SelectContent>
          </Select>
        </div>
      </div>

      {query.isError ? (
        <ReportError query={query} what="dead stock report" />
      ) : (
        <ReportBody busy={query.isPlaceholderData}>
          <div className="grid gap-3 max-md:grid-cols-2 max-md:gap-2.5 max-md:[&>*]:min-w-0 sm:grid-cols-2 lg:grid-cols-4">
            <TabKpiCard label="Items" loading={isLoading} value={(data?.summary.totalDeadItems ?? 0).toLocaleString(locale)} />
            <TabKpiCard label="Quantity" loading={isLoading} value={(data?.summary.totalDeadQty ?? 0).toLocaleString(locale)} />
            <TabKpiCard label="Money tied up" loading={isLoading} value={formatMoney(data?.summary.totalDeadValue ?? 0)} />
            <TabKpiCard label="Risk level" loading={isLoading} value={data?.summary.theme ?? '—'} />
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
                    <TableHead>Supplier</TableHead>
                    <TableHead className="text-right">Stock qty</TableHead>
                    <TableHead className="text-right">Stock value</TableHead>
                    <TableHead className="text-right">Days unsold</TableHead>
                    <TableHead>Severity</TableHead>
                    <TableHead>Recommendation</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {data.items.length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={8} className="py-8 text-center text-muted-foreground">
                        Nothing has gone unsold for {daysUnsold} days.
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
                        <TableCell className="text-muted-foreground">{item.supplier}</TableCell>
                        <TableCell className="text-right tabular-nums">{item.currentStock.toLocaleString(locale)}</TableCell>
                        <TableCell className="text-right"><Amount value={item.stockValue} /></TableCell>
                        <TableCell className="text-right tabular-nums">{item.daysUnsold}</TableCell>
                        <TableCell>
                          <span className="inline-flex items-center gap-1.5 text-sm">
                            <span aria-hidden="true">{getSeverityIcon(item.severity)}</span>
                            {humanizeEnum(item.severity)}
                          </span>
                        </TableCell>
                        <TableCell>
                          <Badge variant={RECOMMENDATION_VARIANT[item.recommendation] ?? 'secondary'}>
                            {getRecommendationLabel(item.recommendation)}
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
        </ReportBody>
      )}
    </div>
  );
}

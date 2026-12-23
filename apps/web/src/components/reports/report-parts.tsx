import { useState, type ReactNode } from 'react';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Skeleton } from '@/components/ui/skeleton';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { getApiErrorMessage } from '@/lib/api-error';
import { getRegionalFormat } from '@/lib/regional-format';
import { cn } from '@/lib/cn';

/** One figure above a report: a label and a value, or a skeleton while it loads. */
export function TabKpiCard({
  label,
  value,
  hint,
  loading,
  valueClassName,
}: {
  label: string;
  value: ReactNode;
  hint?: ReactNode;
  loading?: boolean;
  valueClassName?: string;
}) {
  return (
    <Card className="surface-2">
      <CardContent className="p-4 max-md:p-3!">
        <p className="text-xs font-semibold uppercase tracking-[0.14em] text-muted-foreground max-md:font-medium max-md:normal-case max-md:tracking-normal">{label}</p>
        {loading ? (
          <Skeleton className="mt-2 h-8 w-24" aria-label={`Loading ${label}`} />
        ) : (
          <p className={cn('mt-2 text-2xl max-md:mt-1 max-md:text-xl max-md:wrap-anywhere font-semibold tabular-nums text-foreground', valueClassName)}>{value}</p>
        )}
        {hint && !loading ? <p className="mt-1 text-xs text-muted-foreground">{hint}</p> : null}
      </CardContent>
    </Card>
  );
}

/** Server-side paging for reports that return { pagination: { page, limit, totalCount } }. */
export function ReportPager({
  pagination,
  onPage,
  disabled,
}: {
  pagination?: { page?: number; limit?: number; totalCount?: number };
  onPage: (page: number) => void;
  disabled?: boolean;
}) {
  const page = Number(pagination?.page ?? 1);
  const limit = Number(pagination?.limit ?? 50) || 50;
  const totalCount = Number(pagination?.totalCount ?? 0);
  const pages = Math.max(1, Math.ceil(totalCount / limit));
  if (pages <= 1 && page <= 1) return null;
  const locale = getRegionalFormat().locale;
  return (
    <div className="flex items-center justify-end gap-2 pt-3 text-sm max-md:flex-wrap print:hidden" aria-label="Report pages">
      <span className="text-muted-foreground">
        Page {page.toLocaleString(locale)} of {pages.toLocaleString(locale)} · {totalCount.toLocaleString(locale)} rows
      </span>
      <Button variant="outline" size="sm" disabled={disabled || page <= 1} onClick={() => onPage(page - 1)}>
        Previous
      </Button>
      <Button variant="outline" size="sm" disabled={disabled || page >= pages} onClick={() => onPage(page + 1)}>
        Next
      </Button>
    </div>
  );
}

/** Page number that falls back to 1 whenever the filters change (no effect needed). */
export function usePageFor(filters: unknown) {
  const key = JSON.stringify(filters ?? null);
  const [state, setState] = useState({ key, page: 1 });
  const page = state.key === key ? state.page : 1;
  return [page, (next: number) => setState({ key, page: next })] as const;
}

/** True when the report spans more than one server page (totals then cover only this page). */
export function isPaged(pagination?: { limit?: number; totalCount?: number }): boolean {
  const limit = Number(pagination?.limit ?? 50) || 50;
  return Number(pagination?.totalCount ?? 0) > limit;
}

type ErrorQuery = { error: unknown; refetch: () => unknown };

/** A failed report request: says so, with Retry, instead of reading as "nothing found". */
export function ReportError({ query, what }: { query: ErrorQuery; what: string }) {
  return (
    <FormErrorBanner
      message={getApiErrorMessage(query.error, `Could not load the ${what}.`)}
      onRetry={() => void query.refetch()}
    />
  );
}

/** Report content that dims while newer figures load over the ones on screen. */
export function ReportBody({ busy, className, children }: { busy?: boolean; className?: string; children: ReactNode }) {
  return (
    <div className={cn('space-y-4 transition-opacity', busy && 'opacity-60', className)} aria-busy={busy || undefined}>
      {children}
    </div>
  );
}

/** Empty chart area for a period with nothing in it. */
export function ChartEmpty({ message = 'No data for this period. Try a wider date range.' }: { message?: string }) {
  return (
    <div className="flex h-[180px] items-center justify-center rounded-lg border border-dashed border-border px-4 text-center text-sm text-muted-foreground">
      {message}
    </div>
  );
}

/** Monthly totals the API worked out ("2026-11"), labelled for the charts ("Nov 26"). */
export function monthlyFromApi(months: unknown, value: (m: { count: number; totalValue: number }) => number = (m) => m.totalValue) {
  const list = Array.isArray(months) ? (months as Array<{ month?: string; count?: number; totalValue?: number }>) : [];
  const formatter = new Intl.DateTimeFormat(getRegionalFormat().locale, { month: 'short', year: '2-digit' });
  return list
    .filter((m) => typeof m.month === 'string' && /^\d{4}-\d{2}$/.test(m.month))
    .map((m) => {
      const [year, month] = (m.month as string).split('-').map(Number);
      return {
        key: m.month as string,
        month: formatter.format(new Date(year, month - 1, 1)),
        value: value({ count: Number(m.count ?? 0), totalValue: Number(m.totalValue ?? 0) }),
      };
    })
    .sort((a, b) => a.key.localeCompare(b.key));
}

/** A CSV name that carries the period: "po-report_2026-11-08_2026-12-07.csv". */
export function reportFileName(base: string, range?: { dateFrom?: string; dateTo?: string }): string {
  const parts = [base, range?.dateFrom, range?.dateTo].filter(Boolean);
  return `${parts.join('_')}.csv`;
}

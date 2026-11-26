import { useMemo, type ElementType } from 'react';
import { useNavigate } from 'react-router-dom';
import { ClipboardList, ShoppingCart, Zap } from '@/components/ui/icons';
import { Skeleton } from '@/components/ui/skeleton';
import { useFastMovingReport } from '@/hooks/use-reports';
import { useModuleUsable } from '@/hooks/use-module-config';
import type { DashboardViewData } from '@/lib/dashboard-demo-data';
import { EMPTY_DASHBOARD } from '@/lib/dashboard-demo-data';
import { cn } from '@/lib/cn';
import { localDateString } from '@/lib/local-date';

/** Fast movers shown on the dashboard: enough to act on, without a full table. */
export const FAST_MOVING_ROWS = 3;

type InsightStatProps = {
  label: string;
  value: number;
  hint: string;
  icon: ElementType;
  iconClassName: string;
  onClick: () => void;
};

/** One count on a single line: icon, label, value. The hint is the tooltip and the accessible name. */
function InsightStat({ label, value, hint, icon: Icon, iconClassName, onClick }: InsightStatProps) {
  return (
    <button
      type="button"
      onClick={onClick}
      title={hint}
      aria-label={`${label}: ${value}. ${hint}`}
      className={cn(
        'flex w-full items-center gap-3 rounded-lg px-3 py-2.5 text-left transition-colors hover:bg-accent',
        'focus-visible:outline-hidden focus-visible:ring-2 focus-visible:ring-primary focus-visible:ring-offset-2',
      )}
    >
      <Icon className={cn('h-4 w-4 shrink-0', iconClassName)} aria-hidden />
      <span className="min-w-0 flex-1 truncate text-xs text-muted-foreground">{label}</span>
      <span className="text-lg font-semibold tabular-nums text-foreground">{value}</span>
    </button>
  );
}

type DashboardInsightsPanelProps = {
  dashboard?: DashboardViewData;
  shopId?: string;
  isLoading?: boolean;
};

/**
 * Operational insights in one compact row: pending purchase and sales orders, and the
 * top fast-moving products of the last 30 days.
 */
export function DashboardInsightsPanel({
  dashboard,
  shopId,
  isLoading = false,
}: DashboardInsightsPanelProps) {
  const navigate = useNavigate();
  const usable = useModuleUsable();
  const ctx = dashboard?.kpiContext ?? EMPTY_DASHBOARD.kpiContext;

  const fastMovingRange = useMemo(() => {
    const to = new Date();
    const from = new Date();
    from.setDate(from.getDate() - 30);
    return { dateFrom: localDateString(from), dateTo: localDateString(to) };
  }, []);

  const { data: fastMovingRaw = [], isLoading: fastMovingLoading } = useFastMovingReport(
    { shopId, dateFrom: fastMovingRange.dateFrom, dateTo: fastMovingRange.dateTo, limit: FAST_MOVING_ROWS },
    { enabled: !!shopId },
  );

  const fastMovingRows = useMemo(() => {
    if (!Array.isArray(fastMovingRaw)) return [];
    return fastMovingRaw.slice(0, FAST_MOVING_ROWS).map((row: Record<string, unknown>) => ({
      productCode: String(row.product_code ?? row.productCode ?? ''),
      description: String(row.description ?? ''),
      issuedQty: Number(row.total_issued_qty ?? row.totalIssuedQty ?? 0),
    }));
  }, [fastMovingRaw]);

  const showPo = usable('/purchase-orders');
  const showSo = usable('/sales');

  return (
    <section aria-label="Operational insights" className="rounded-[10px] border border-border bg-card px-4 py-3">
      <h2 className="text-sm font-semibold text-foreground">Operational Insights</h2>
      <div className="mt-2 grid gap-3 md:grid-cols-[minmax(0,1fr)_minmax(0,1.6fr)] md:divide-x md:divide-border">
        <div className="flex flex-col justify-center gap-0.5">
          {isLoading ? (
            <>
              <Skeleton className="h-10 w-full" />
              <Skeleton className="h-10 w-full" />
            </>
          ) : (
            <>
              {/* Only counts whose module the user can open, like the KPI strip. */}
              {showPo && (
                <InsightStat
                  label="Pending purchase orders"
                  value={ctx.pendingPurchaseOrders}
                  hint="Confirmed POs not yet fully received"
                  icon={ClipboardList}
                  iconClassName="text-blue-600 dark:text-blue-400"
                  onClick={() => navigate('/purchase-orders')}
                />
              )}
              {showSo && (
                <InsightStat
                  label="Pending sales orders"
                  value={ctx.pendingSalesOrders}
                  hint="Confirmed orders not yet fulfilled"
                  icon={ShoppingCart}
                  iconClassName="text-primary"
                  onClick={() => navigate('/sales')}
                />
              )}
            </>
          )}
        </div>

        <div className="min-w-0 md:pl-4">
          <p className="flex items-center gap-1.5 text-xs font-medium text-muted-foreground">
            <Zap className="h-3.5 w-3.5 text-amber-500" aria-hidden />
            Top fast-moving products · last 30 days
          </p>
          {!shopId ? (
            <p className="py-3 text-xs text-muted-foreground">Select a single plant to see fast-moving products.</p>
          ) : fastMovingLoading || isLoading ? (
            <div className="mt-2 space-y-1.5">
              {Array.from({ length: FAST_MOVING_ROWS }).map((_, i) => <Skeleton key={i} className="h-6 w-full" />)}
            </div>
          ) : fastMovingRows.length === 0 ? (
            <p className="py-3 text-xs text-muted-foreground">No goods issues recorded in the last 30 days.</p>
          ) : (
            <ol className="mt-1.5 divide-y divide-border" aria-label="Top fast-moving products">
              {fastMovingRows.map((row) => (
                <li key={row.productCode} className="flex items-center gap-3 py-1.5 text-xs">
                  <span className="w-20 shrink-0 truncate font-medium text-foreground">{row.productCode}</span>
                  <span className="min-w-0 flex-1 truncate text-muted-foreground" title={row.description}>{row.description}</span>
                  <span className="shrink-0 tabular-nums text-foreground">{row.issuedQty} issued</span>
                </li>
              ))}
            </ol>
          )}
        </div>
      </div>
    </section>
  );
}

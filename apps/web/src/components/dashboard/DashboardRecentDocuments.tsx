import type { ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { Skeleton } from '@/components/ui/skeleton';
import { StatusBadge } from '@/components/shared/status-badge';

/** Rows each recent-documents card shows on the dashboard. */
export const RECENT_DOCUMENT_ROWS = 3;

export type RecentDocumentRow = {
  id: string;
  number: string;
  date: string;
  /** Supplier, reason or customer: the second thing people look for. */
  detail?: string;
  /** Right-aligned figure, such as the receipt value. */
  amount?: string;
  status: string;
};

type DashboardRecentDocumentsProps = {
  title: string;
  rows: RecentDocumentRow[] | undefined;
  isLoading: boolean;
  emptyText: string;
  viewAllHref?: string;
  viewAllLabel?: string;
  action?: ReactNode;
};

/**
 * A compact "latest documents" card: the newest few rows as one-line entries (number
 * and date, detail, amount, status) with a link to the full list.
 */
export function DashboardRecentDocuments({
  title,
  rows,
  isLoading,
  emptyText,
  viewAllHref,
  viewAllLabel = 'View all',
  action,
}: DashboardRecentDocumentsProps) {
  const shown = (rows ?? []).slice(0, RECENT_DOCUMENT_ROWS);
  return (
    <section aria-label={title} className="rounded-[10px] border border-border bg-card px-4 py-3">
      <div className="flex items-center justify-between gap-3">
        <h2 className="text-sm font-semibold text-foreground">{title}</h2>
        {viewAllHref && (rows?.length ?? 0) > 0 && (
          <Link to={viewAllHref} className="text-xs font-medium text-primary hover:underline">
            {viewAllLabel}
          </Link>
        )}
      </div>
      {isLoading ? (
        <div className="mt-2 space-y-1.5">
          {Array.from({ length: RECENT_DOCUMENT_ROWS }).map((_, i) => <Skeleton key={i} className="h-8 w-full" />)}
        </div>
      ) : shown.length === 0 ? (
        <div className="flex items-center justify-between gap-3 py-3">
          <p className="text-xs text-muted-foreground">{emptyText}</p>
          {action}
        </div>
      ) : (
        <ul className="mt-1.5 divide-y divide-border">
          {shown.map((row) => (
            <li key={row.id} className="grid grid-cols-[minmax(0,7rem)_minmax(0,1fr)_auto_auto] items-center gap-3 py-2 text-xs">
              <span className="min-w-0">
                <span className="block truncate font-medium text-foreground">{row.number}</span>
                <span className="block text-[11px] text-muted-foreground">{row.date}</span>
              </span>
              <span className="min-w-0 truncate text-muted-foreground" title={row.detail}>{row.detail ?? ''}</span>
              <span className="whitespace-nowrap text-right tabular-nums text-foreground">{row.amount ?? ''}</span>
              <StatusBadge status={row.status} />
            </li>
          ))}
        </ul>
      )}
    </section>
  );
}

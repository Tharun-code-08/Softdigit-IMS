import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { formatAmount, useJournalEntriesPage, type JournalEntryStatus } from '@/hooks/accounting/use-journal-entries';
import { DataTablePagination } from '@/components/shared/data-table-pagination';
import { Input } from '@/components/ui/input';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from './format-date';

export const ENTRY_STATUS_LABEL: Record<JournalEntryStatus, string> = {
  DRAFT: 'Draft',
  PENDING_APPROVAL: 'Waiting for approval',
  POSTED: 'Posted',
  CANCELLED: 'Cancelled',
};
export const ENTRY_STATUS_CLASS: Record<JournalEntryStatus, string> = {
  DRAFT: 'bg-slate-100 text-slate-700 dark:bg-muted dark:text-slate-300',
  PENDING_APPROVAL: 'bg-amber-100 text-amber-800 dark:bg-amber-500/15 dark:text-amber-300',
  POSTED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  CANCELLED: 'bg-rose-100 text-rose-700 dark:bg-rose-500/15 dark:text-rose-300',
};

const FILTERS: { value: JournalEntryStatus | undefined; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'DRAFT', label: 'Drafts' },
  { value: 'PENDING_APPROVAL', label: 'Waiting for approval' },
  { value: 'POSTED', label: 'Posted' },
  { value: 'CANCELLED', label: 'Cancelled' },
];

/** Journal entries, newest first, filtered by status and searched on the server, one page at a time. */
export function JournalEntriesPage() {
  const navigate = useNavigate();
  const [status, setStatus] = useState<JournalEntryStatus | undefined>(undefined);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const q = useDebouncedValue(search.trim(), 300);
  const query = useJournalEntriesPage({ status, page, limit, q });
  const { isLoading, isError } = query;
  const entries = query.data?.rows;
  const totalCount = query.data?.pagination.totalCount ?? 0;
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');

  return (
    <div>
      <PageHeader title="Journal entries" description="Manual postings to the ledger; a posted entry is cancelled by its reversal">
        <div className="flex flex-wrap gap-2">
          <Button variant="outline" asChild>
            <Link to="/accounting/recurring-journals">Recurring journals</Link>
          </Button>
          {canPost ? (
            <Button asChild>
              <Link to="/accounting/journals/new">New journal entry</Link>
            </Button>
          ) : null}
        </div>
      </PageHeader>

      <div className="mb-4 flex flex-wrap items-center gap-2" role="group" aria-label="Filter by status">
        <div className="m-chip-row max-md:w-screen md:contents">
        {FILTERS.map((filter) => (
          <button
            key={filter.label}
            type="button"
            aria-pressed={status === filter.value}
            onClick={() => {
              setStatus(filter.value);
              setPage(1);
            }}
            className={cn(
              'rounded-full border px-3 py-1 text-sm transition-colors',
              status === filter.value ? 'border-primary bg-primary text-primary-foreground' : 'border-border bg-card hover:bg-accent',
            )}
          >
            {filter.label}
          </button>
        ))}
        </div>
        <Input
          type="search"
          className="h-8 w-full sm:ml-auto sm:w-64"
          placeholder="Search number, remarks or reference"
          aria-label="Search journal entries"
          value={search}
          onChange={(e) => {
            setSearch(e.target.value);
            setPage(1);
          }}
        />
      </div>

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the journal entries.
        </p>
      ) : isLoading ? (
        <div className="h-48 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading journal entries" />
      ) : !entries || entries.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">
          {q
            ? 'No journal entry matches this search.'
            : status
            ? 'No journal entries with this status.'
            : `No journal entries yet.${canPost ? ' Use New journal entry for adjustments that invoices, bills and payments do not post on their own.' : ''}`}
        </p>
      ) : (
        <div className={cn('overflow-x-auto rounded-xl border border-border bg-card transition-opacity', query.isPlaceholderData && 'opacity-60')}>
          <table className="w-full text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Number</th>
                <th className="px-4 py-2 font-medium">Date</th>
                <th data-mobile-cell="wide" className="px-4 py-2 font-medium">Remarks</th>
                <th className="px-4 py-2 font-medium">Status</th>
                <th data-mobile-cell="amount" className="px-4 py-2 text-right font-medium">Amount</th>
              </tr>
            </thead>
            <tbody>
              {entries.map((entry) => (
                <tr key={entry.id} className="border-b border-border/60 last:border-0 hover:bg-accent/40" {...rowOpenProps(() => navigate(`/accounting/journals/${entry.id}`))}>
                  <td className="whitespace-nowrap px-4 py-2 font-mono text-xs">
                    <Link to={`/accounting/journals/${entry.id}`} className="text-primary hover:underline">
                      {entry.entryNumber}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2">{formatDate(entry.postingDate)}</td>
                  <td className="max-w-md truncate px-4 py-2 text-muted-foreground">{entry.remarks || entry.reference || '—'}</td>
                  <td className="px-4 py-2">
                    <span className={cn('rounded px-2 py-0.5 text-xs font-medium', ENTRY_STATUS_CLASS[entry.status])}>{ENTRY_STATUS_LABEL[entry.status]}</span>
                  </td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatAmount(entry.totalDebit)}</td>
                </tr>
              ))}
            </tbody>
          </table>
          <DataTablePagination
            page={page}
            totalPages={Math.max(1, Math.ceil(totalCount / limit))}
            total={totalCount}
            limit={limit}
            onPageChange={setPage}
            onLimitChange={(next) => {
              setLimit(next);
              setPage(1);
            }}
          />
        </div>
      )}
    </div>
  );
}

export default JournalEntriesPage;

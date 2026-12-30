import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { type PaymentEntryStatus, type PaymentEntryType, usePaymentEntriesPage } from '@/hooks/accounting/use-payment-entries';
import { DataTablePagination } from '@/components/shared/data-table-pagination';
import { SearchInput } from '@/components/shared/search-input';
import { Card } from '@/components/ui/card';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { rowOpenProps } from '@/lib/row-open';
import { formatDate } from './format-date';
import { StatusPill, type StatusTone } from './StatusPill';

export const PAYMENT_STATUS_LABEL: Record<PaymentEntryStatus, string> = {
  PENDING_APPROVAL: 'Waiting for approval',
  SUBMITTED: 'Posted',
  REJECTED: 'Rejected',
  CANCELLED: 'Cancelled',
};
export const PAYMENT_STATUS_TONE: Record<PaymentEntryStatus, StatusTone> = {
  PENDING_APPROVAL: 'warning',
  SUBMITTED: 'success',
  REJECTED: 'neutral',
  CANCELLED: 'neutral',
};

const TYPES: { value: PaymentEntryType | undefined; label: string }[] = [
  { value: undefined, label: 'All' },
  { value: 'RECEIVE', label: 'Received' },
  { value: 'PAY', label: 'Paid' },
];

// The kind buttons sit one level down, so the phone size of a chip row does not reach them by itself.
const CHIP = 'h-7 px-2.5 text-xs max-md:min-h-[38px] max-md:shrink-0 max-md:rounded-full max-md:px-3.5';

/** Payment entries, newest first: money received from customers and paid to suppliers, with what is still unallocated. */
export function PaymentEntriesPage() {
  const navigate = useNavigate();
  const [paymentType, setPaymentType] = useState<PaymentEntryType | undefined>(undefined);
  const [unallocatedOnly, setUnallocatedOnly] = useState(false);
  const [search, setSearch] = useState('');
  const [page, setPage] = useState(1);
  const [limit, setLimit] = useState(50);
  const q = useDebouncedValue(search.trim(), 300);
  // Filters and search run on the server, so they cover every entry, not just this page.
  const query = usePaymentEntriesPage({ paymentType, unallocated: unallocatedOnly, page, limit, q });
  const { isLoading, isError } = query;
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const shown = query.data?.rows ?? [];
  const totalCount = query.data?.pagination.totalCount ?? 0;

  return (
    <div>
      <PageHeader title="Payment entries" description="Money received and paid, allocated to invoices and bills; what is left is an advance">
        {canPost ? (
          <div className="flex flex-wrap gap-2">
            <Button asChild>
              <Link to="/accounting/payment-entries/new?type=RECEIVE">Receive payment</Link>
            </Button>
            <Button asChild variant="outline">
              <Link to="/accounting/payment-entries/new?type=PAY">Pay supplier</Link>
            </Button>
          </div>
        ) : null}
      </PageHeader>

      {/* Apps plan S15: the simple screens, for one invoice or bill paid in full or in part. */}
      <p className="mb-4 text-sm text-muted-foreground">
        One invoice or bill, nothing else? Use the simple <Link to="/payments" className="text-primary hover:underline">customer receipt</Link> or{' '}
        <Link to="/supplier-payments" className="text-primary hover:underline">supplier payment</Link>.
      </p>

      <Card className="m-flat surface-1 mb-3 p-3 max-md:p-0">
        <div className="m-chip-row mb-2 flex flex-wrap gap-1.5 max-md:mb-2.5! max-md:flex-nowrap max-md:px-4!">
          <div className="contents" role="group" aria-label="Filter by kind">
            {TYPES.map((t) => (
              <Button key={t.label} type="button" size="sm" variant={paymentType === t.value ? 'default' : 'outline'} className={CHIP} aria-pressed={paymentType === t.value} onClick={() => {
                  setPaymentType(t.value);
                  setPage(1);
                }}>
                {t.label}
              </Button>
            ))}
          </div>
          <Button type="button" size="sm" variant={unallocatedOnly ? 'default' : 'outline'} className={CHIP} aria-pressed={unallocatedOnly} onClick={() => {
              setUnallocatedOnly((v) => !v);
              setPage(1);
            }}>
            With money left to allocate
          </Button>
        </div>
        <SearchInput
          className="w-full sm:w-80"
          placeholder="Search number, party or reference"
          ariaLabel="Search payment entries"
          value={search}
          onChange={(value) => {
            setSearch(value);
            setPage(1);
          }}
        />
      </Card>

      {isError ? (
        <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
          Could not load the payment entries. Payment entries need active books.
        </p>
      ) : isLoading ? (
        <div className="h-48 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading payment entries" />
      ) : shown.length === 0 ? (
        <p className="rounded-xl border border-dashed border-border p-8 text-center text-sm text-muted-foreground">{q ? 'No payment entry matches this search.' : 'No payment entries here yet.'}</p>
      ) : (
        <div className={cn('overflow-x-auto rounded-xl border border-border bg-card transition-opacity', query.isPlaceholderData && 'opacity-60')}>
          <table className="w-full min-w-[48rem] text-sm">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="px-4 py-2 font-medium">Number</th>
                <th className="px-4 py-2 font-medium">Date</th>
                <th data-mobile-cell="wide" className="px-4 py-2 font-medium">Party</th>
                <th className="px-4 py-2 font-medium">Method</th>
                <th data-mobile-cell="amount" className="px-4 py-2 text-right font-medium">Amount</th>
                <th className="px-4 py-2 text-right font-medium">Unallocated</th>
                <th className="px-4 py-2 font-medium">Status</th>
              </tr>
            </thead>
            <tbody>
              {shown.map((entry) => (
                <tr key={entry.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => navigate(`/accounting/payment-entries/${entry.id}`))}>
                  <td className="whitespace-nowrap px-4 py-2">
                    <Link to={`/accounting/payment-entries/${entry.id}`} className="font-mono text-xs text-primary hover:underline">
                      {entry.entryNumber}
                    </Link>
                  </td>
                  <td className="whitespace-nowrap px-4 py-2">{formatDate(entry.postingDate)}</td>
                  <td className="px-4 py-2">
                    <span className="mr-1 text-xs text-muted-foreground">{entry.paymentType === 'RECEIVE' ? 'From' : 'To'}</span>
                    {entry.partyName}
                  </td>
                  <td className="px-4 py-2">{entry.method}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatAmount(entry.amount)}</td>
                  <td className="px-4 py-2 text-right tabular-nums">{formatAmount(entry.unallocated, true)}</td>
                  <td className="px-4 py-2">
                    <StatusPill tone={PAYMENT_STATUS_TONE[entry.status]}>{PAYMENT_STATUS_LABEL[entry.status]}</StatusPill>
                  </td>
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

export default PaymentEntriesPage;

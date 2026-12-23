import { EmptyState } from '@/components/shared/empty-state';
import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import {
  allocateOldestFirst,
  allocationsFrom,
  type PaymentAllocation,
  type PaymentEntry,
  sumAmounts,
  useAllocatePaymentEntry,
  useCancelPaymentEntry,
  useOutstanding,
  usePaymentEntry,
  useUnreconcileAllocation,
} from '@/hooks/accounting/use-payment-entries';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './format-date';
import { AllocationTable } from './AllocationTable';
import { PAYMENT_STATUS_CLASS, PAYMENT_STATUS_LABEL } from './PaymentEntriesPage';

const cell = 'px-3 py-1.5 text-right tabular-nums';

/** One payment entry: what it settled, unreconciling, allocating what is left, and cancelling. */
export function PaymentEntryPage() {
  const { id } = useParams<{ id: string }>();
  const { data: entry, isLoading, isError } = usePaymentEntry(id);
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const canBank = hasPermission(useAuthStore((s) => s.user), 'accounting:bank');

  if (isError) {
    return (
      <p role="alert" className="rounded-lg border border-destructive/30 bg-destructive/5 p-4 text-sm text-destructive">
        Could not load the payment entry.
      </p>
    );
  }
  if (isLoading || !entry) return <div className="h-64 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading payment entry" />;

  const receiving = entry.paymentType === 'RECEIVE';
  const posted = entry.status === 'SUBMITTED';
  return (
    <div>
      <PageHeader title={entry.entryNumber} description={`${receiving ? 'Received from' : 'Paid to'} ${entry.partyName}`}>
        <span className={cn('rounded-full px-2 py-0.5 text-xs font-medium', PAYMENT_STATUS_CLASS[entry.status])} data-testid="payment-status">
          {PAYMENT_STATUS_LABEL[entry.status]}
        </span>
        {posted && !receiving && canBank ? (
          <Button asChild size="sm" variant="outline">
            <Link to={`/accounting/banking/cheques?entry=${entry.id}`}>Print cheque</Link>
          </Button>
        ) : null}
      </PageHeader>

      {entry.status === 'REJECTED' && entry.rejectionReason ? <p className="mb-4 text-sm text-muted-foreground">Rejected: {entry.rejectionReason}</p> : null}
      {entry.status === 'CANCELLED' && entry.cancelReason ? <p className="mb-4 text-sm text-muted-foreground">Cancelled: {entry.cancelReason}</p> : null}
      {entry.status === 'PENDING_APPROVAL' ? (
        <p className="mb-4 rounded-lg border border-amber-300/60 bg-amber-50 p-3 text-sm text-amber-900 dark:border-amber-500/30 dark:bg-amber-500/10 dark:text-amber-200">
          Waiting for approval. Nothing is posted or allocated until it is approved from the approvals inbox.
        </p>
      ) : null}

      <dl className="m-kpi-grid grid gap-3 sm:grid-cols-4" data-testid="payment-facts">
        {[
          ['Amount', formatAmount(entry.amount)],
          ['Allocated', formatAmount(entry.allocated)],
          ['Left to allocate', formatAmount(entry.unallocated)],
          ['Date', formatDate(entry.postingDate)],
          ['Method', entry.method],
          [receiving ? 'Received into' : 'Paid from', entry.accountName],
          // TDS deducted on an advance: the supplier is credited with the whole amount, the bank paid out the rest.
          ...(Number(entry.tdsAmount ?? 0) > 0
            ? [
                [`TDS (${entry.tdsSectionCode ?? 'section'} at ${Number(entry.tdsRate)}%)`, formatAmount(entry.tdsAmount)],
                ['Paid out', formatAmount(entry.paidOut)],
              ]
            : []),
          ['Reference', entry.reference ?? '—'],
          ['Remarks', entry.remarks ?? '—'],
        ].map(([label, value]) => (
          <div key={label} className="rounded-xl border border-border bg-card p-3">
            <dt className="text-xs font-medium text-muted-foreground">{label}</dt>
            <dd className="mt-0.5 font-medium tabular-nums">{value}</dd>
          </div>
        ))}
      </dl>

      <Allocations entry={entry} canPost={canPost && posted} />
      {canPost && posted && Number(entry.unallocated) > 0 ? <AllocateRest entry={entry} /> : null}
      {canPost && posted && Number(entry.allocated) === 0 ? <CancelEntry entry={entry} /> : null}

      <p className="mt-6 text-sm">
        <Link to="/accounting/payment-entries" className="text-muted-foreground hover:underline">
          ← All payment entries
        </Link>
      </p>
    </div>
  );
}

function Allocations({ entry, canPost }: { entry: PaymentEntry; canPost: boolean }) {
  const unreconcile = useUnreconcileAllocation(entry.id);
  const [undoing, setUndoing] = useState<string | null>(null);
  const [reason, setReason] = useState('');

  const onUndo = (allocation: PaymentAllocation) =>
    unreconcile.mutate(
      { allocationId: allocation.id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success(`${allocation.documentNumber} is owed ${formatAmount(allocation.amount)} again`);
          setUndoing(null);
          setReason('');
        },
        onError: (error) => toast.error(getApiErrorMessage(error, 'Could not unreconcile')),
      },
    );

  return (
    <section className="mt-6" aria-labelledby="allocations-heading">
      <h2 id="allocations-heading" className="mb-2 font-semibold">
        Allocations
      </h2>
      {entry.allocations.length === 0 ? (
        <EmptyState compact className="rounded-xl border border-dashed border-border" title="Nothing allocated yet." />
      ) : (
        <div className="overflow-x-auto rounded-xl border border-border bg-card">
          <table className="w-full min-w-[36rem] text-sm" data-testid="allocations">
            <thead className="border-b border-border text-xs text-muted-foreground">
              <tr>
                <th className="px-3 py-2 text-left font-medium">{entry.paymentType === 'RECEIVE' ? 'Invoice' : 'Bill'}</th>
                <th className="px-3 py-2 text-left font-medium">When</th>
                <th data-mobile-cell="amount" className="px-3 py-2 text-right font-medium">Amount</th>
                <th className="px-3 py-2 text-left font-medium" />
              </tr>
            </thead>
            <tbody>
              {entry.allocations.map((a) => {
                const undo = a.reversesAllocationId !== null;
                return (
                  <tr key={a.id} className={cn('border-b border-border/60 last:border-0', (undo || a.reversed) && 'text-muted-foreground')}>
                    <td className="whitespace-nowrap px-3 py-1.5 font-mono text-xs">{a.documentNumber}</td>
                    <td className="px-3 py-1.5">
                      {formatDate(a.createdAt)}
                      {undo ? <span className="ml-2 text-xs">Unreconciled{a.reason ? `: ${a.reason}` : ''}</span> : null}
                    </td>
                    <td className={cell}>{formatAmount(a.amount)}</td>
                    <td className="px-3 py-1.5">
                      {canPost && !undo && !a.reversed ? (
                        undoing === a.id ? (
                          <div className="flex flex-wrap items-center gap-2">
                            <Input aria-label="Why unreconcile?" placeholder="Why?" className="h-8 w-48" value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} autoFocus />
                            <Button size="sm" variant="destructive" disabled={reason.trim().length < 3 || unreconcile.isPending} onClick={() => onUndo(a)}>
                              Unreconcile
                            </Button>
                            <Button size="sm" variant="ghost" onClick={() => setUndoing(null)}>
                              Keep
                            </Button>
                          </div>
                        ) : (
                          <Button size="sm" variant="outline" onClick={() => setUndoing(a.id)}>
                            Unreconcile
                          </Button>
                        )
                      ) : null}
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </section>
  );
}

function AllocateRest({ entry }: { entry: PaymentEntry }) {
  const { data: outstanding, isLoading, isError, error, refetch } = useOutstanding(entry.paymentType, entry.partyId);
  const allocate = useAllocatePaymentEntry(entry.id);
  const [amounts, setAmounts] = useState<Record<string, string>>({});
  const documents = outstanding?.documents ?? [];
  const allocations = allocationsFrom(documents, amounts);
  const chosen = sumAmounts(allocations.map((a) => a.amount));
  const left = Number(entry.unallocated);
  const overOpen = documents.some((d) => Number(amounts[d.documentId] ?? 0) > Number(d.open));

  const save = () =>
    allocate.mutate(allocations, {
      onSuccess: () => {
        toast.success(`Allocated ${formatAmount(chosen)}`);
        setAmounts({});
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not allocate')),
    });

  return (
    <section className="mt-6 space-y-3" aria-labelledby="allocate-rest-heading">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="allocate-rest-heading" className="font-semibold">
          Allocate the {formatAmount(left)} left
        </h2>
        <Button variant="outline" size="sm" disabled={documents.length === 0} onClick={() => setAmounts(allocateOldestFirst(documents, left))}>
          Allocate oldest first
        </Button>
      </div>
      {isError ? (
        <QueryErrorLine error={error} what="open documents" onRetry={() => void refetch()} />
      ) : isLoading ? (
        <div className="h-24 animate-pulse rounded-xl bg-muted" aria-busy="true" aria-label="Loading open documents" />
      ) : (
        <AllocationTable documents={documents} amounts={amounts} onChange={(docId, value) => setAmounts((cur) => ({ ...cur, [docId]: value }))} disabled={allocate.isPending} />
      )}
      <div className={cn('flex flex-wrap items-center gap-3', documents.length === 0 && 'hidden')}>
        <Button onClick={save} disabled={allocations.length === 0 || chosen > left || overOpen || allocate.isPending}>
          {allocate.isPending ? 'Allocating…' : `Allocate ${formatAmount(chosen)}`}
        </Button>
        {chosen > left ? <span className="text-sm text-destructive">More than is left on the entry.</span> : null}
        {overOpen ? <span className="text-sm text-destructive">An allocation is more than that document has open.</span> : null}
      </div>
    </section>
  );
}

function CancelEntry({ entry }: { entry: PaymentEntry }) {
  const cancel = useCancelPaymentEntry(entry.id);
  const [open, setOpen] = useState(false);
  const [reason, setReason] = useState('');
  const onCancel = () =>
    cancel.mutate(reason.trim(), {
      onSuccess: () => {
        toast.success(`${entry.entryNumber} cancelled; its voucher is reversed`);
        setOpen(false);
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not cancel the entry')),
    });
  return (
    <div className="mt-6">
      {open ? (
        <div className="m-fields flex flex-wrap items-end gap-2">
          <label className="space-y-1 text-sm">
            <span className="text-xs font-medium text-muted-foreground">Why is it being cancelled?</span>
            <Input value={reason} maxLength={500} onChange={(e) => setReason(e.target.value)} autoFocus />
          </label>
          <Button variant="destructive" onClick={onCancel} disabled={cancel.isPending || reason.trim().length < 3}>
            {cancel.isPending ? 'Cancelling…' : 'Cancel entry'}
          </Button>
          <Button variant="ghost" onClick={() => setOpen(false)} disabled={cancel.isPending}>
            Keep it
          </Button>
        </div>
      ) : (
        <Button variant="outline" onClick={() => setOpen(true)}>
          Cancel entry
        </Button>
      )}
    </div>
  );
}

export default PaymentEntryPage;

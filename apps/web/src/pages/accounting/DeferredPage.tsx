import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner } from '@/components/shared/form-error-banner';
import { LoadingSkeleton } from '@/components/shared/loading-skeleton';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { type DeferredSchedule, useDeferredSchedules, useProcessDeferred } from '@/hooks/accounting/use-deferred';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { day, money } from './banking-format';

const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const STATUS: Record<DeferredSchedule['status'], string> = { ACTIVE: 'Running', COMPLETED: 'Recognized', CANCELLED: 'Cancelled' };

/**
 * Deferred revenue and expense (accounting roadmap 6.4): document lines for a service over a period, held in Deferred
 * Revenue (invoices) or Deferred Expense (supplier bills) and recognized month by month (each month on its last day, by
 * days), by the nightly job or on demand.
 */
export function DeferredPage() {
  const canPost = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  const [status, setStatus] = useState<DeferredSchedule['status'] | ''>('ACTIVE');
  const [kind, setKind] = useState<DeferredSchedule['kind'] | ''>('');
  const schedulesQuery = useDeferredSchedules({ status: status || undefined, kind: kind || undefined });
  const { data: rows = [], isLoading } = schedulesQuery;
  const process = useProcessDeferred();
  const onProcess = () =>
    process.mutate(
      {},
      {
        onSuccess: (r) => {
          if (r.failed.length) toast.error(`${r.posted} month(s) recognized; ${r.failed.length} could not post: ${r.failed[0].reason}`);
          else toast.success(r.posted ? `${r.posted} month(s) recognized: ${money(r.amount)}` : 'Nothing is due yet');
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not recognize what is due')),
      },
    );
  const totals = rows.reduce((t, r) => ({ amount: t.amount + Number(r.amount), recognized: t.recognized + Number(r.recognizedAmount), remaining: t.remaining + Number(r.remainingAmount) }), { amount: 0, recognized: 0, remaining: 0 });

  return (
    <div className="space-y-6">
      <PageHeader title="Deferred revenue and expense" description="Services billed or bought ahead of their period, recognized month by month" />
      <section className={section} aria-labelledby="deferred-heading">
        <div className="flex flex-wrap items-end justify-between gap-3">
          <div>
            <h2 id="deferred-heading" className="font-semibold">
              Schedules
            </h2>
            <p className="text-xs text-muted-foreground">
              Give an invoice line a service period and its revenue waits in Deferred Revenue; give a supplier bill line one and its cost waits in Deferred Expense. Each month is recognized on its last day, by days, every night; process to catch up now.
            </p>
          </div>
          <div className="m-filters flex flex-wrap items-end gap-3">
            <label className="space-y-1 text-sm">
              <span className="block text-xs font-medium text-muted-foreground">Kind</span>
              <ChoiceSelect
                aria-label="Show kind"
                className="w-32"
                emptyLabel="Both"
                value={kind}
                onValueChange={(next) => setKind(next as DeferredSchedule['kind'] | '')}
                options={[{ value: 'REVENUE', label: 'Revenue' }, { value: 'EXPENSE', label: 'Expense' }]}
              />
            </label>
            <label className="space-y-1 text-sm">
              <span className="block text-xs font-medium text-muted-foreground">Show</span>
              <ChoiceSelect
                aria-label="Show schedules"
                className="w-36"
                emptyLabel="All"
                value={status}
                onValueChange={(next) => setStatus(next as DeferredSchedule['status'] | '')}
                options={[{ value: 'ACTIVE', label: 'Running' }, { value: 'COMPLETED', label: 'Recognized' }, { value: 'CANCELLED', label: 'Cancelled' }]}
              />
            </label>
            {canPost ? (
              <Button onClick={onProcess} disabled={process.isPending}>
                {process.isPending ? 'Recognizing…' : 'Recognize what is due'}
              </Button>
            ) : null}
          </div>
        </div>
        {schedulesQuery.isError ? (
          <FormErrorBanner message={getApiErrorMessage(schedulesQuery.error, 'Could not load the deferred schedules.')} onRetry={() => void schedulesQuery.refetch()} />
        ) : isLoading ? (
          <LoadingSkeleton rows={4} cols={6} />
        ) : rows.length ? (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[56rem] text-sm" data-testid="deferred-schedules">
              <thead className="border-b border-border text-left text-xs text-muted-foreground">
                <tr>
                  <th className={th}>Document</th>
                  <th className={th}>Kind</th>
                  <th className={th}>Line</th>
                  <th className={th}>Service period</th>
                  <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Amount</th>
                  <th className={cn(th, 'text-right')}>Recognized</th>
                  <th className={cn(th, 'text-right')}>Left</th>
                  <th className={th}>Next</th>
                  <th className={th}>Status</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((r) => (
                  <tr key={r.id} className="border-b border-border/60 align-top last:border-0">
                    <td className={cn(td, 'font-medium')}>{r.documentNumber}</td>
                    <td className={cn(td, 'text-xs text-muted-foreground')}>{r.kind === 'REVENUE' ? 'Revenue' : 'Expense'}</td>
                    <td className={td}>{r.description}</td>
                    <td className={cn(td, 'whitespace-nowrap')}>
                      {day(r.startDate)} – {day(r.endDate)}
                    </td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(r.amount)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(r.recognizedAmount)}</td>
                    <td className={cn(td, 'text-right tabular-nums')}>{money(r.remainingAmount)}</td>
                    <td className={cn(td, 'text-xs')}>
                      {r.next ? (
                        <>
                          {money(r.next.amount)} on {day(r.next.periodEnd)}
                          {r.next.note ? <p className="text-destructive">{r.next.note}</p> : null}
                        </>
                      ) : (
                        '—'
                      )}
                    </td>
                    <td className={cn(td, r.status === 'CANCELLED' ? 'text-muted-foreground' : '')}>{STATUS[r.status]}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot className="border-t border-border text-sm font-medium">
                <tr>
                  <td className={td} colSpan={4}>
                    {rows.length} schedule{rows.length === 1 ? '' : 's'}
                  </td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(totals.amount)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(totals.recognized)}</td>
                  <td className={cn(td, 'text-right tabular-nums')}>{money(totals.remaining)}</td>
                  <td className={td} colSpan={2} />
                </tr>
              </tfoot>
            </table>
          </div>
        ) : (
          <EmptyState compact title="No schedules here. An invoice or supplier bill line with a service period starts one." />
        )}
      </section>
    </div>
  );
}

export default DeferredPage;

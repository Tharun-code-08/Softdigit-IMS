import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { type RevaluationLine, useCancelFxRevaluation, useFxRevaluationPreview, useFxRevaluations, usePostFxRevaluation } from '@/hooks/accounting/use-fx-revaluations';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { day, money } from './banking-format';

const caption = 'block text-xs font-medium text-muted-foreground';
const section = 'space-y-3 rounded-xl border border-border bg-card p-4';
const th = 'py-2 pr-3 font-medium';
const td = 'py-1.5 pr-3';
const fail = (fallback: string) => (e: unknown) => toast.error(getApiErrorMessage(e, fallback));

/** A receivable worth more, or a payable worth less, is a gain. */
const effect = (l: RevaluationLine) => (l.partyType === 'CUSTOMER' ? Number(l.difference) : -Number(l.difference));

/**
 * Exchange rate revaluation (accounting roadmap 6.2): the open foreign-currency invoices and bills restated at the rate
 * on a date. The unrealized gain or loss is posted that day and reversed the next, so receipts and payments keep
 * settling against each document's own rate.
 */
export function FxRevaluationSection({ asOf, canClose }: { asOf: string; canClose: boolean }) {
  const [date, setDate] = useState(asOf);
  const [asked, setAsked] = useState<string | null>(null);
  const [remarks, setRemarks] = useState('');
  const preview = useFxRevaluationPreview(asked);
  const post = usePostFxRevaluation();
  const shown = preview.data && preview.data.date === asked ? preview.data : undefined;
  const blocked = !shown || shown.problems.length > 0 || shown.lines.length === 0 || Boolean(shown.existingId);

  const onPost = () =>
    post.mutate(
      { date: shown!.date, remarks: remarks.trim() || undefined },
      {
        onSuccess: () => {
          toast.success(`Revalued on ${day(shown!.date)}`);
          setRemarks('');
          setAsked(null);
        },
        onError: fail('Could not post the revaluation'),
      },
    );

  return (
    <section className={section} aria-labelledby="revaluation-heading" data-testid="fx-revaluation">
      <h2 id="revaluation-heading" className="font-semibold">
        Revaluation
      </h2>
      <p className="text-xs text-muted-foreground">
        Restates the open foreign-currency invoices and bills at the rate on a date (usually a month end). The unrealized gain or loss is posted that day and reversed the next.
      </p>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Revalue on</span>
          <Input aria-label="Revaluation date" type="date" max={asOf} className="w-44" value={date} onChange={(e) => setDate(e.target.value)} />
        </label>
        <Button variant="outline" onClick={() => setAsked(date)} disabled={!date || preview.isFetching}>
          {preview.isFetching ? 'Working out…' : 'Preview'}
        </Button>
      </div>
      {preview.error ? (
        <p className="text-sm text-destructive" role="alert">
          {getApiErrorMessage(preview.error, 'Could not work out the revaluation')}
        </p>
      ) : null}
      {shown ? (
        <div className="space-y-3" data-testid="fx-revaluation-preview">
          {shown.problems.map((p) => (
            <p key={p} className="text-sm text-destructive" role="alert">
              {p}
            </p>
          ))}
          {shown.existingId ? <p className="text-sm text-amber-700 dark:text-amber-300">Already revalued on {day(shown.date)}: cancel that revaluation below to revalue again.</p> : null}
          {shown.lines.length ? (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[52rem] text-sm">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className={th}>Document</th>
                    <th className={cn(th, 'text-right')}>Open</th>
                    <th className={cn(th, 'text-right')}>Its rate</th>
                    <th className={cn(th, 'text-right')}>Rate on {day(shown.date)}</th>
                    <th className={cn(th, 'text-right')}>Carried at</th>
                    <th className={cn(th, 'text-right')}>Worth</th>
                    <th data-mobile-cell="amount" className={cn(th, 'text-right')}>Gain or loss</th>
                  </tr>
                </thead>
                <tbody>
                  {shown.lines.map((l) => (
                    <tr key={l.documentId} className="border-b border-border/60 last:border-0">
                      <td className={td}>
                        <span className="font-medium">{l.documentNumber}</span>
                        <span className="ml-2 text-xs text-muted-foreground">{l.documentType === 'INVOICE' ? 'receivable' : 'payable'}</span>
                      </td>
                      <td className={cn(td, 'text-right tabular-nums')}>
                        {l.currency} {money(l.openAmount)}
                      </td>
                      <td className={cn(td, 'text-right tabular-nums')}>{Number(l.documentRate)}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{Number(l.closingRate)}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{money(l.carryingValue)}</td>
                      <td className={cn(td, 'text-right tabular-nums')}>{money(l.revaluedValue)}</td>
                      <td className={cn(td, 'text-right tabular-nums', effect(l) < 0 ? 'text-destructive' : '')}>{effect(l) === 0 ? '—' : `${effect(l) > 0 ? 'gain' : 'loss'} ${money(Math.abs(effect(l)))}`}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : shown.problems.length ? null : (
            <p className="text-sm text-muted-foreground">Nothing is open in a foreign currency on {day(shown.date)}.</p>
          )}
          {shown.lines.length ? (
            <p className="text-sm tabular-nums" data-testid="fx-revaluation-totals">
              Unrealized gain {shown.baseCurrency} {money(shown.totals.gain)} · loss {money(shown.totals.loss)} · net {Number(shown.totals.net) >= 0 ? 'gain' : 'loss'} {money(Math.abs(Number(shown.totals.net)))}
            </p>
          ) : null}
          {canClose && shown.lines.length ? (
            <div className="m-fields flex flex-wrap items-end gap-3">
              <label className="space-y-1 text-sm">
                <span className={caption}>Remarks</span>
                <Input aria-label="Revaluation remarks" className="w-64" maxLength={500} value={remarks} onChange={(e) => setRemarks(e.target.value)} />
              </label>
              <Button onClick={onPost} disabled={blocked || post.isPending}>
                {post.isPending ? 'Posting…' : 'Post revaluation'}
              </Button>
            </div>
          ) : null}
        </div>
      ) : null}
      <RevaluationHistory canClose={canClose} />
    </section>
  );
}

function RevaluationHistory({ canClose }: { canClose: boolean }) {
  const { data: rows = [] } = useFxRevaluations();
  const cancel = useCancelFxRevaluation();
  const [cancelling, setCancelling] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  if (!rows.length) return null;
  const onCancel = (id: string) =>
    cancel.mutate(
      { id, reason: reason.trim() },
      {
        onSuccess: () => {
          toast.success('Revaluation cancelled');
          setCancelling(null);
          setReason('');
        },
        onError: fail('Could not cancel the revaluation'),
      },
    );
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-sm" data-testid="fx-revaluation-history">
        <thead className="border-b border-border text-left text-xs text-muted-foreground">
          <tr>
            <th className={th}>Date</th>
            <th className={th}>Status</th>
            <th className={cn(th, 'text-right')}>Documents</th>
            <th className={cn(th, 'text-right')}>Gain</th>
            <th className={cn(th, 'text-right')}>Loss</th>
            <th className={th}>Remarks</th>
            <th className={th} />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r.id} className="border-b border-border/60 align-top last:border-0">
              <td className={td}>{day(r.revaluationDate)}</td>
              <td className={cn(td, r.status === 'CANCELLED' ? 'text-muted-foreground' : '')}>{r.status === 'POSTED' ? 'Posted' : 'Cancelled'}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{r._count?.lines ?? '—'}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(r.totalGain)}</td>
              <td className={cn(td, 'text-right tabular-nums')}>{money(r.totalLoss)}</td>
              <td className={cn(td, 'text-xs text-muted-foreground')}>{r.status === 'CANCELLED' ? `Cancelled: ${r.cancelReason ?? ''}` : (r.remarks ?? '')}</td>
              <td className={cn(td, 'text-right')}>
                {canClose && r.status === 'POSTED' ? (
                  cancelling === r.id ? (
                    <span className="inline-flex items-center gap-2">
                      <Input aria-label="Cancel reason" className="h-8 w-48" placeholder="Why" value={reason} onChange={(e) => setReason(e.target.value)} />
                      <Button size="sm" variant="destructive" onClick={() => onCancel(r.id)} disabled={reason.trim().length < 3 || cancel.isPending}>
                        Cancel it
                      </Button>
                    </span>
                  ) : (
                    <Button size="sm" variant="outline" onClick={() => setCancelling(r.id)}>
                      Cancel
                    </Button>
                  )
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

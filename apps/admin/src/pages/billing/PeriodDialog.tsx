import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { localDay } from '@/lib/leads-api';
import { day, paise } from '@/lib/lifecycle-api';
import { moneyApi } from '@/lib/money-api';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none';

/** The end of a picked day in India, as an instant (a paid period ends at the end of its last day). */
function endOfDayIst(dayText: string): string {
  return new Date(`${dayText}T23:59:59+05:30`).toISOString();
}

/**
 * End or shorten the paid period (release 13), always through a preview. No money moves: a refund is made in Razorpay
 * or by bank transfer and recorded on the payment. The workspace is told. Asks for a code first.
 */
export function PeriodDialog({ companyId, endsAt, onClose }: { companyId: string; endsAt: string; onClose: () => void }) {
  const today = localDay(new Date());
  const [requestId] = useState(() => crypto.randomUUID());
  const [choice, setChoice] = useState<'now' | 'date'>('now');
  const [date, setDate] = useState(today);
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();

  const target = choice === 'now' ? new Date().toISOString().slice(0, 16) : date;
  const endsAtIso = choice === 'now' ? null : endOfDayIst(date);
  const preview = useQuery({
    queryKey: ['tenant', companyId, 'period-preview', choice, target],
    queryFn: () => moneyApi.periodPreview(companyId, endsAtIso ?? new Date().toISOString()),
    enabled: choice === 'now' || /^\d{4}-\d{2}-\d{2}$/.test(date),
  });
  const save = useMutation({
    mutationFn: (body: Parameters<typeof moneyApi.changePeriod>[1]) => moneyApi.changePeriod(companyId, body),
    onSuccess: async (r) => {
      await queryClient.invalidateQueries({ queryKey: ['tenant', companyId] });
      toast.show(r.replayed ? 'This change was already made' : r.endedNow ? 'Paid period ended' : `Paid period shortened by ${r.daysRemoved} days`, 'success');
      onClose();
    },
  });

  const p = preview.data;
  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setFormError(null);
    if (!p?.change) return setFormError(p?.blocked?.message ?? 'Wait for the preview.');
    const why = reason.trim();
    if (why.length < 3) return setFormError('Give a reason (at least 3 characters); it is kept in the audit log.');
    save.mutate({ endsAt: p.change.endsAt, expectedEndsAt: endsAt, reason: why, requestId });
  };
  const error = formError ?? (save.error ? errorMessage(save.error) : null);

  return (
    <Dialog title="End or shorten the paid period" description={`The paid period runs until ${day(endsAt)}.`} onClose={onClose} busy={save.isPending} size="md">
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="End or shorten the paid period">
        <fieldset className="space-y-2 text-sm">
          <legend className="font-medium">New end</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="period" checked={choice === 'now'} onChange={() => setChoice('now')} /> End it now
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="period" checked={choice === 'date'} onChange={() => setChoice('date')} /> End on
            <input className={`${inputClass} w-auto`} type="date" value={date} min={today} onChange={(e) => { setDate(e.target.value); setChoice('date'); }} aria-label="End on this day" />
          </label>
        </fieldset>

        {preview.isPending ? (
          <p className="text-sm text-slate-500">Working out what changes…</p>
        ) : preview.error ? (
          <p role="alert" className="text-sm text-red-700">{errorMessage(preview.error)}</p>
        ) : p?.blocked ? (
          <p role="status" className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">{p.blocked.message}</p>
        ) : p?.change ? (
          <div role="status" className="space-y-1 rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
            <p>
              {p.change.endedNow ? 'The paid period ends now and the plan lapses: the workspace becomes read-only until it pays.' : `The paid period will end on ${day(p.change.endsAt)}, ${p.change.daysRemoved} days sooner.`}
            </p>
            {p.unusedNetPaise !== null && <p>Unused part of the current payment, before GST: about <strong>{paise(p.unusedNetPaise)}</strong>. Refund it separately if that is agreed.</p>}
            <p className="text-xs text-slate-500">{p.note} The workspace’s owners and billing contact are told.</p>
          </div>
        ) : null}

        <label className="block space-y-1 text-sm">
          <span className="font-medium">Reason</span> <span className="text-slate-500">(required, kept in the audit log)</span>
          <textarea className={inputClass} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>

        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={save.isPending} className={buttonClass('secondary')}>
            Cancel
          </button>
          <button type="submit" disabled={save.isPending || !p?.change} className={buttonClass('danger')}>
            {save.isPending ? 'Saving…' : choice === 'now' ? 'End paid period' : 'Shorten paid period'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

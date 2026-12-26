import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { useDebouncedValue } from '@/components/ui/SearchInput';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { localDay } from '@/lib/leads-api';
import { paise } from '@/lib/lifecycle-api';
import { moneyApi, rupeesToPaiseStrict, type BillingPayment } from '@/lib/money-api';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-ring focus:outline-none';

/**
 * Refund or credit one payment (release 13). The Control Center records a refund made in Razorpay or by bank transfer;
 * it never sends money. A credit note can be issued with a reason, never more than was paid, and only once the CA has
 * approved credit notes (PLATFORM_CREDIT_NOTES_ENABLED). Both ask for a code first.
 */
export function RefundDialog({ companyId, payment, creditNotesEnabled, onClose }: { companyId: string; payment: BillingPayment; creditNotesEnabled: boolean; onClose: () => void }) {
  const left = Math.max(0, payment.amountPaise - payment.refundedPaise);
  // A payment that is refunded in full can still be credited.
  const canRefund = payment.status === 'paid' && left > 0;
  const creditable = Math.max(0, payment.amountPaise - payment.creditedPaise);
  const today = localDay(new Date());
  const [refundRequestId] = useState(() => crypto.randomUUID());
  const [creditRequestId] = useState(() => crypto.randomUUID());
  const [amount, setAmount] = useState(() => {
    const most = canRefund ? left : creditable;
    return most > 0 ? String(most / 100) : '';
  });
  const [mode, setMode] = useState<'refund' | 'credit'>(canRefund ? 'refund' : 'credit');
  const [reference, setReference] = useState('');
  const [refundedOn, setRefundedOn] = useState(today);
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const toast = useToast();
  const queryClient = useQueryClient();

  const amountPaise = rupeesToPaiseStrict(amount);
  const debounced = useDebouncedValue(amountPaise, 300);
  const preview = useQuery({
    queryKey: ['tenant', companyId, 'refund-preview', payment.id, debounced],
    queryFn: () => moneyApi.refundPreview(companyId, payment.id, debounced!),
    enabled: debounced !== null && debounced > 0,
  });

  const done = async (message: string) => {
    await queryClient.invalidateQueries({ queryKey: ['tenant', companyId] });
    toast.show(message, 'success');
    onClose();
  };
  const refund = useMutation({
    mutationFn: (body: Parameters<typeof moneyApi.recordRefund>[2]) => moneyApi.recordRefund(companyId, payment.id, body),
    onSuccess: (r) => done(r.replayed ? 'This refund was already recorded' : `Refund recorded: ${paise(r.refundedPaise)} refunded in all`),
  });
  const credit = useMutation({
    mutationFn: (body: Parameters<typeof moneyApi.issueCreditNote>[2]) => moneyApi.issueCreditNote(companyId, payment.id, body),
    onSuccess: (r) => done(r.replayed ? 'This credit note was already issued' : `Credit note ${r.invoiceNumber} issued for ${paise(r.totalPaise)}`),
  });
  const busy = refund.isPending || credit.isPending;

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (busy) return;
    setFormError(null);
    if (amountPaise === null || amountPaise < 1) return setFormError('Enter the amount in rupees, with up to two decimals.');
    const why = reason.trim();
    if (why.length < 3) return setFormError('Give a reason (at least 3 characters); it is kept in the audit log.');
    if (mode === 'refund') {
      if (amountPaise > left) return setFormError(`At most ${paise(left)} is left to refund on this payment.`);
      const ref = reference.trim();
      if (payment.method === 'razorpay' && !/^rfnd_[A-Za-z0-9]{6,40}$/.test(ref)) return setFormError('Enter the Razorpay refund id. It starts with rfnd_.');
      if (ref.length < 3 || ref.length > 64) return setFormError('Enter the bank reference of the refund (3 to 64 characters).');
      if (refundedOn > today) return setFormError('The refund cannot be in the future.');
      refund.mutate({ amountPaise, reference: ref, refundedOn, reason: why, requestId: refundRequestId });
    } else {
      if (!creditNotesEnabled) return setFormError('Credit notes are off until the CA approves them.');
      credit.mutate({ amountPaise, reason: why, requestId: creditRequestId });
    }
  };

  const p = preview.data;
  const error = formError ?? (refund.error ? errorMessage(refund.error) : null) ?? (credit.error ? errorMessage(credit.error) : null);

  return (
    <Dialog title="Refund or credit this payment" description={`Paid ${paise(payment.amountPaise)} (${payment.method === 'offline' ? 'bank transfer' : 'Razorpay'}). Refunded so far ${paise(payment.refundedPaise)}; credited so far ${paise(payment.creditedPaise)}.`} onClose={onClose} busy={busy} size="lg">
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Refund or credit this payment">
        <fieldset className="flex gap-4 text-sm">
          <legend className="sr-only">What to do</legend>
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" checked={mode === 'refund'} disabled={!canRefund} onChange={() => setMode('refund')} /> Record a refund
          </label>
          <label className="flex items-center gap-2">
            <input type="radio" name="mode" checked={mode === 'credit'} onChange={() => setMode('credit')} /> Issue a credit note
          </label>
        </fieldset>

        <label className="block space-y-1 text-sm">
          <span className="font-medium">Amount, GST included (₹)</span>
          <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} autoComplete="off" />
        </label>

        {p && amountPaise === debounced ? (
          <div role="status" className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
            <table className="w-full text-sm">
              <caption className="sr-only">GST split of this amount</caption>
              <tbody>
                <tr><th scope="row" className="py-0.5 text-left font-normal">Taxable value</th><td className="text-right tabular-nums">{paise(p.breakdown.netPaise)}</td></tr>
                {p.breakdown.igstPaise > 0 ? (
                  <tr><th scope="row" className="py-0.5 text-left font-normal">IGST</th><td className="text-right tabular-nums">{paise(p.breakdown.igstPaise)}</td></tr>
                ) : (
                  <>
                    <tr><th scope="row" className="py-0.5 text-left font-normal">CGST</th><td className="text-right tabular-nums">{paise(p.breakdown.cgstPaise)}</td></tr>
                    <tr><th scope="row" className="py-0.5 text-left font-normal">SGST</th><td className="text-right tabular-nums">{paise(p.breakdown.sgstPaise)}</td></tr>
                  </>
                )}
                <tr className="border-t border-slate-200 font-medium"><th scope="row" className="py-0.5 text-left">Total</th><td className="text-right tabular-nums">{paise(p.breakdown.amountPaise)}</td></tr>
              </tbody>
            </table>
            <p className="mt-1 text-xs text-slate-500">
              Left to refund {paise(p.refundablePaise)}. Left to credit {paise(p.creditablePaise)}{p.payment.invoiceNumber ? ` against ${p.payment.invoiceNumber}` : ''}.
            </p>
            {(mode === 'refund' ? p.problems : p.creditNote.why ? [p.creditNote.why] : []).map((problem) => (
              <p key={problem} className="mt-1 text-xs text-amber-800">{problem}</p>
            ))}
          </div>
        ) : (
          <p className="text-xs text-slate-500">{preview.isFetching ? 'Working out the GST…' : preview.error ? errorMessage(preview.error) : 'Type the amount to see the GST split.'}</p>
        )}

        {mode === 'refund' ? (
          <>
            <p className="text-sm text-slate-600">
              This records a refund you already made {payment.method === 'offline' ? 'by bank transfer' : 'in the Razorpay dashboard'}. It does not send money.
            </p>
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="block space-y-1 text-sm">
                <span className="font-medium">{payment.method === 'offline' ? 'Bank reference of the refund' : 'Razorpay refund id'}</span>
                <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" placeholder={payment.method === 'offline' ? 'UTR' : 'rfnd_…'} />
              </label>
              <label className="block space-y-1 text-sm">
                <span className="font-medium">Refunded on</span>
                <input className={inputClass} type="date" value={refundedOn} max={today} onChange={(e) => setRefundedOn(e.target.value)} />
              </label>
            </div>
          </>
        ) : creditNotesEnabled ? (
          <p className="text-sm text-slate-600">The credit note gets its own number, reduces the invoice, and splits the GST as above. The total credited can never be more than was paid.</p>
        ) : (
          <p className="rounded-md bg-amber-50 px-3 py-2 text-sm text-amber-900">
            Credit notes are off until the CA approves them. Record the refund now; issue the credit note once they are switched on.
          </p>
        )}

        <label className="block space-y-1 text-sm">
          <span className="font-medium">Reason</span> <span className="text-slate-500">(required{mode === 'credit' ? ', kept with the credit note' : ''} and in the audit log)</span>
          <textarea className={inputClass} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} />
        </label>

        {error && (
          <p role="alert" className="rounded-md bg-red-50 px-3 py-2 text-sm text-red-700">
            {error}
          </p>
        )}
        <div className="flex justify-end gap-2">
          <button type="button" onClick={onClose} disabled={busy} className={buttonClass('secondary')}>
            Cancel
          </button>
          <button type="submit" disabled={busy || (mode === 'credit' && !creditNotesEnabled)} className={buttonClass('primary')}>
            {mode === 'refund' ? (refund.isPending ? 'Recording…' : 'Record refund') : credit.isPending ? 'Issuing…' : 'Issue credit note'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

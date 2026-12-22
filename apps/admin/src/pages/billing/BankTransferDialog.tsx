import { useMutation, useQueryClient } from '@tanstack/react-query';
import { useState, type FormEvent } from 'react';
import { buttonClass } from '@/components/ui/button';
import { Dialog } from '@/components/ui/Dialog';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { enterpriseApi, gstOn, planName, rupeesToPaise, type OfflinePaymentInput } from '@/lib/enterprise-api';
import { localDay } from '@/lib/leads-api';
import { paise, type BillingCycle, type PaidPlan } from '@/lib/lifecycle-api';
import { Select } from '@/components/ui/Select';

const inputClass = 'w-full rounded-md border border-slate-300 bg-white px-3 py-1.5 text-sm focus:border-slate-500 focus:outline-none';
/** The GST rate the preview uses until the admin types another one (the server's rate applies when the box is empty). */
const STANDARD_GST = 18;
const MAX_PAISE = 2_000_000_000;

/** The GST rate typed in the box: undefined = empty, null = not a whole percent from 0 to 28. */
function parseGst(text: string): number | undefined | null {
  if (text.trim() === '') return undefined;
  if (!/^\d{1,2}$/.test(text.trim())) return null;
  const value = Number(text.trim());
  return value <= 28 ? value : null;
}

/**
 * Record money that arrived by bank transfer: it activates the plan and the customer gets the GST invoice. One request
 * id per dialog, so a second click or a retry records the payment once.
 */
export function BankTransferDialog({ companyId, onClose }: { companyId: string; onClose: () => void }) {
  const [requestId] = useState(() => crypto.randomUUID());
  const today = localDay(new Date());
  const [plan, setPlan] = useState<PaidPlan>('PLUS');
  const [cycle, setCycle] = useState<BillingCycle>('YEARLY');
  const [amount, setAmount] = useState('');
  const [gst, setGst] = useState('');
  const [reference, setReference] = useState('');
  const [receivedOn, setReceivedOn] = useState(today);
  const [legalName, setLegalName] = useState('');
  const [gstin, setGstin] = useState('');
  const [stateCode, setStateCode] = useState('');
  const [address, setAddress] = useState('');
  const [reason, setReason] = useState('');
  const [formError, setFormError] = useState<string | null>(null);
  const queryClient = useQueryClient();
  const toast = useToast();

  const net = rupeesToPaise(amount);
  const gstValue = parseGst(gst);
  const rate = gstValue === undefined ? STANDARD_GST : gstValue;
  const previewGst = net !== null && rate !== null && net >= 100 && net <= MAX_PAISE ? gstOn(net, rate) : null;

  const save = useMutation({
    mutationFn: (body: OfflinePaymentInput & { reason: string; requestId: string }) => enterpriseApi.recordBankTransfer(companyId, body),
    onSuccess: async (result) => {
      // Every tenant query (billing, plan, overview) starts with this key.
      await queryClient.invalidateQueries({ queryKey: ['tenant', companyId] });
      toast.show(result.replayed ? 'This bank transfer was already recorded' : 'Bank transfer recorded, plan activated and invoice issued', 'success');
      onClose();
    },
  });

  const submit = (event: FormEvent) => {
    event.preventDefault();
    if (save.isPending) return;
    setFormError(null);
    if (net === null) return setFormError('Enter the amount received in rupees, with up to two decimals.');
    if (net < 100) return setFormError('The amount must be at least INR 1.');
    if (net > MAX_PAISE) return setFormError('The amount is too large. Check it and try again.');
    if (gstValue === null) return setFormError('GST must be a whole percent from 0 to 28, or empty to use the standard rate.');
    const ref = reference.trim();
    if (ref.length < 3 || ref.length > 64) return setFormError('The bank reference (UTR) must be 3 to 64 characters.');
    if (!/^\d{4}-\d{2}-\d{2}$/.test(receivedOn)) return setFormError('Pick the day the money arrived.');
    if (receivedOn > today) return setFormError('The money cannot have arrived in the future.');
    if (stateCode.trim() && !/^\d{1,2}$/.test(stateCode.trim())) return setFormError('The state code is the 2-digit GST state code, such as 33.');
    const why = reason.trim();
    if (why.length < 3) return setFormError('Give a reason (at least 3 characters); it is kept in the audit log.');

    const details = {
      ...(legalName.trim() ? { legalName: legalName.trim() } : {}),
      ...(gstin.trim() ? { gstin: gstin.trim().toUpperCase() } : {}),
      ...(stateCode.trim() ? { stateCode: stateCode.trim() } : {}),
      ...(address.trim() ? { address: address.trim() } : {}),
    };
    save.mutate({
      plan,
      billingCycle: cycle,
      netPaise: net,
      ...(gstValue !== undefined ? { gstPercent: gstValue } : {}),
      reference: ref,
      receivedOn,
      ...(Object.keys(details).length > 0 ? { billingDetails: details } : {}),
      reason: why,
      requestId,
    });
  };

  const error = formError ?? (save.error ? errorMessage(save.error) : null);

  return (
    <Dialog
      title="Record bank transfer"
      description="Use this when the customer paid by bank transfer. It activates the plan and sends them the GST invoice."
      onClose={onClose}
      busy={save.isPending}
      size="lg"
    >
      <form noValidate onSubmit={submit} className="space-y-4" aria-label="Record bank transfer">
        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Plan</span>
            <Select className={inputClass} value={plan} onChange={(e) => setPlan(e.target.value as PaidPlan)}>
              <option value="PLUS">{planName('PLUS')}</option>
              <option value="PRO">{planName('PRO')}</option>
            </Select>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Billing</span>
            <Select className={inputClass} value={cycle} onChange={(e) => setCycle(e.target.value as BillingCycle)}>
              <option value="YEARLY">Yearly</option>
              <option value="MONTHLY">Monthly</option>
            </Select>
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Amount received, before GST (₹)</span>
            <input className={inputClass} inputMode="decimal" value={amount} onChange={(e) => setAmount(e.target.value)} placeholder="60,000" autoComplete="off" />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">GST rate (%)</span>
            <input className={inputClass} inputMode="numeric" value={gst} onChange={(e) => setGst(e.target.value)} placeholder={`${STANDARD_GST} (standard)`} autoComplete="off" />
          </label>
        </div>

        {previewGst !== null && net !== null ? (
          <p role="status" className="rounded-md bg-slate-50 px-3 py-2 text-sm text-slate-700">
            Amount {paise(net)} + GST at {rate}% {paise(previewGst)} = <strong>{paise(net + previewGst)}</strong> in total on the invoice.
            {gstValue === undefined && ' The server rate is used if it is different.'}
          </p>
        ) : (
          <p className="text-xs text-slate-500">Type the amount to see the GST and the total.</p>
        )}

        <div className="grid gap-3 sm:grid-cols-2">
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Bank reference (UTR)</span>
            <input className={inputClass} value={reference} onChange={(e) => setReference(e.target.value)} maxLength={64} autoComplete="off" />
          </label>
          <label className="block space-y-1 text-sm">
            <span className="font-medium">Money arrived on</span>
            <input className={inputClass} type="date" value={receivedOn} max={today} onChange={(e) => setReceivedOn(e.target.value)} />
          </label>
        </div>

        <details className="rounded-md border border-slate-200 px-3 py-2 text-sm">
          <summary className="cursor-pointer font-medium">Invoice details (optional)</summary>
          <p className="mt-1 text-xs text-slate-500">Leave empty to use the details already saved for this workspace.</p>
          <div className="mt-2 grid gap-3 sm:grid-cols-2">
            <label className="block space-y-1">
              <span className="font-medium">Legal name</span>
              <input className={inputClass} value={legalName} onChange={(e) => setLegalName(e.target.value)} maxLength={150} />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">GSTIN</span>
              <input className={`${inputClass} uppercase`} value={gstin} onChange={(e) => setGstin(e.target.value)} maxLength={15} autoComplete="off" />
            </label>
            <label className="block space-y-1">
              <span className="font-medium">State code</span>
              <input className={inputClass} value={stateCode} onChange={(e) => setStateCode(e.target.value)} maxLength={2} inputMode="numeric" placeholder="33" />
            </label>
            <label className="block space-y-1 sm:col-span-2">
              <span className="font-medium">Address</span>
              <input className={inputClass} value={address} onChange={(e) => setAddress(e.target.value)} maxLength={300} />
            </label>
          </div>
        </details>

        <label className="block space-y-1 text-sm">
          <span className="font-medium">Reason</span> <span className="text-slate-500">(required, kept in the audit log)</span>
          <textarea className={inputClass} rows={2} maxLength={500} value={reason} onChange={(e) => setReason(e.target.value)} placeholder="For example: customer emailed the UTR on 5 Dec" />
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
          <button type="submit" disabled={save.isPending} className={buttonClass('primary')}>
            {save.isPending ? 'Recording…' : 'Record payment'}
          </button>
        </div>
      </form>
    </Dialog>
  );
}

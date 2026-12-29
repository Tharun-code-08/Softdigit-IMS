import { Plus } from '@/components/ui/icons';
import { EmptyState } from '@/components/shared/empty-state';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { onAmount } from '@/lib/amount-input';
import { PageHeader } from '@/components/shared/page-header';
import { QueryErrorLine } from '@/components/shared/query-state';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useUpdateBooksSettings } from '@/hooks/accounting/use-accounting-status';
import {
  downloadStatementPdf,
  type LateFeeOutcome,
  type LateFeePreview,
  type PaymentRequest,
  useCancelPaymentRequest,
  useChargeLateFees,
  useLateFeePreview,
  useLateFees,
  usePaymentRequests,
  useRequestPayment,
  useRunStatements,
  useStatementRun,
  useStatementRuns,
} from '@/hooks/accounting/use-collections';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { useConfirm } from '@/hooks/use-confirm';
import { useCustomers } from '@/hooks/use-customers';
import { useInvoices } from '@/hooks/use-invoices';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './format-date';
import { StatusPill } from './StatusPill';
import { formatRegionalDate, formatRegionalDateTime } from '@/lib/format-money';
import { rowOpenProps } from '@/lib/row-open';

const caption = 'block text-xs font-medium text-muted-foreground';
const STATUS_CLASS: Record<string, string> = {
  SENT: 'text-emerald-700 dark:text-emerald-300',
  SKIPPED: 'text-muted-foreground',
  FAILED: 'text-destructive',
};

/** Getting paid: customer statements (one, or emailed to every customer) and payment requests. */
export function CollectionsPage() {
  const user = useAuthStore((s) => s.user);
  const canSend = hasPermission(user, 'accounting:post');
  const canEditSettings = hasPermission(user, 'accounting:close');
  return (
    <div className="space-y-6">
      <PageHeader title="Statements and payment requests" description="Send customers their statements, ask them to pay invoices, and charge late fees" />
      <Statements canSend={canSend} />
      <PaymentRequests canSend={canSend} />
      <LateFees canSend={canSend} canEditSettings={canEditSettings} />
    </div>
  );
}

function Statements({ canSend }: { canSend: boolean }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const customers = useCustomers(undefined, { fetchAll: true });
  const runsQuery = useStatementRuns();
  const runs = runsQuery.data ?? [];
  const runQuery = useStatementRun(selected);
  const run = runQuery.data;
  const runStatements = useRunStatements();

  const onRun = () =>
    runStatements.mutate(
      { from: from || undefined, to: to || undefined },
      {
        onSuccess: (r) => {
          toast.success(`Statements sent: ${r.sent}, skipped: ${r.skipped}${r.failed ? `, failed: ${r.failed}` : ''}`);
          setSelected(r.id);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not run the statements')),
      },
    );

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="statements-heading">
      <h2 id="statements-heading" className="font-semibold">
        Statements of account
      </h2>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>From</span>
          <Input type="date" aria-label="Statement from" value={from} onChange={(e) => setFrom(e.target.value)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>To</span>
          <Input type="date" aria-label="Statement to" value={to} onChange={(e) => setTo(e.target.value)} />
        </label>
        <span className="pb-2 text-xs text-muted-foreground">Blank: the first of this month to today</span>
      </div>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>One customer</span>
          <ChoiceSelect
            aria-label="Statement customer"
            className="w-64"
            search="customers"
            emptyLabel="Choose…"
            value={customerId}
            onValueChange={setCustomerId}
            options={(customers.data ?? []).map((c) => ({ value: c.id, label: c.customerName }))}
          />
        </label>
        <Button variant="outline" disabled={!customerId} onClick={() => downloadStatementPdf(customerId, from, to).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the statement')))}>
          Download PDF
        </Button>
        {canSend ? (
          <Button onClick={onRun} disabled={runStatements.isPending}>
            {runStatements.isPending ? 'Sending…' : 'Email all customers their statements'}
          </Button>
        ) : null}
      </div>

      {runsQuery.isError ? (
        <QueryErrorLine error={runsQuery.error} what="statement runs" onRetry={() => void runsQuery.refetch()} />
      ) : runs.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[32rem] text-sm" data-testid="statement-runs">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-medium">Run</th>
                <th className="py-2 pr-3 font-medium">Period</th>
                <th className="py-2 pr-3 text-right font-medium">Sent</th>
                <th className="py-2 pr-3 text-right font-medium">Skipped</th>
                <th className="py-2 pr-3 text-right font-medium">Failed</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {runs.map((r) => (
                <tr key={r.id} className="border-b border-border/60 last:border-0" {...rowOpenProps(() => setSelected(selected === r.id ? null : r.id))}>
                  <td className="py-1.5 pr-3">{formatRegionalDateTime(r.createdAt)}</td>
                  <td className="py-1.5 pr-3">
                    {formatDate(r.periodFrom)} – {formatDate(r.periodTo)}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{r.sent}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{r.skipped}</td>
                  <td className={cn('py-1.5 pr-3 text-right tabular-nums', r.failed && 'text-destructive')}>{r.failed}</td>
                  <td className="py-1.5 text-right">
                    <Button size="sm" variant="ghost" onClick={() => setSelected(selected === r.id ? null : r.id)}>
                      {selected === r.id ? 'Hide' : 'Details'}
                    </Button>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState compact title="No statement runs yet." />
      )}

      {selected && runQuery.isError ? <QueryErrorLine error={runQuery.error} what="statement run" onRetry={() => void runQuery.refetch()} /> : null}
      {selected && run ? (
        <table className="w-full text-sm" data-testid="statement-run-items">
          <tbody>
            {run.items.map((i) => (
              <tr key={i.id} className="border-b border-border/60 last:border-0">
                <td className="py-1.5 pr-3">{i.customerName}</td>
                <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(i.closingBalance)}</td>
                <td className={cn('py-1.5 pr-3', STATUS_CLASS[i.status])}>{i.status === 'SENT' ? `Sent to ${i.recipient}` : `${i.status === 'SKIPPED' ? 'Skipped' : 'Failed'}: ${i.detail ?? ''}`}</td>
              </tr>
            ))}
          </tbody>
        </table>
      ) : null}
    </section>
  );
}

function PaymentRequests({ canSend }: { canSend: boolean }) {
  const requestsQuery = usePaymentRequests();
  const requests = requestsQuery.data ?? [];
  const invoicesQuery = useInvoices();
  const invoices = invoicesQuery.data ?? [];
  const request = useRequestPayment();
  const cancel = useCancelPaymentRequest();
  const { confirm, confirmDialog } = useConfirm();
  const [asking, setAsking] = useState(false);
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const openOf = (inv: (typeof invoices)[number]) => Number(inv.totalValue) - Number(inv.paidValue ?? 0) - Number(inv.creditedValue ?? 0);
  const open = invoices.filter((inv) => (inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID') && openOf(inv) > 0);

  const close = () => {
    setAsking(false);
    setInvoiceId('');
    setAmount('');
    setMessage('');
  };
  const send = () =>
    request.mutate(
      { invoiceId, amount: amount ? Number(amount) : undefined, message: message.trim() || undefined },
      {
        onSuccess: (r) => {
          toast.success(`Payment request for ${r.invoiceNumber} sent to ${r.recipient}`);
          close();
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not send the payment request')),
      },
    );

  const onCancel = async (r: PaymentRequest) => {
    const ok = await confirm({
      title: `Cancel the payment request for ${r.invoiceNumber}?`,
      description: `The request for ${formatAmount(r.amount)} sent to ${r.recipient} stops; the invoice stays open.`,
      confirmLabel: 'Cancel request',
      cancelLabel: 'Keep it',
      variant: 'destructive',
    });
    if (!ok) return;
    cancel.mutate(r.id, { onSuccess: () => toast.success('Payment request cancelled'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not cancel')) });
  };

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="requests-heading">
      {confirmDialog}
      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 id="requests-heading" className="font-semibold">
          Payment requests
        </h2>
        {canSend && !asking ? (
          <Button size="sm" onClick={() => setAsking(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Request a payment
          </Button>
        ) : null}
      </div>
      {canSend && invoicesQuery.isError ? <QueryErrorLine error={invoicesQuery.error} what="open invoices" onRetry={() => void invoicesQuery.refetch()} /> : null}
      {canSend && asking ? (
        <div className="m-fields flex flex-wrap items-end gap-3" data-testid="payment-request-form">
          <label className="space-y-1 text-sm">
            <span className={caption}>Invoice</span>
            <ChoiceSelect
              aria-label="Invoice to request"
              className="w-full sm:w-72"
              search="invoices"
              emptyLabel="Choose an open invoice…"
              value={invoiceId}
              onValueChange={setInvoiceId}
              options={open.map((inv) => ({ value: inv.id, label: `${inv.invoiceNumber} · ${inv.customer?.customerName ?? ''} · ${formatAmount(openOf(inv))}` }))}
            />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Amount (blank: all that is open)</span>
            <Input aria-label="Amount to request" inputMode="decimal" className="w-40" value={amount} onChange={onAmount(setAmount)} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Message</span>
            <Input aria-label="Request message" className="w-full sm:w-72" placeholder="How to pay: UPI, bank details…" maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <Button onClick={send} disabled={!invoiceId || request.isPending}>
            {request.isPending ? 'Sending…' : 'Send request'}
          </Button>
          <Button variant="ghost" onClick={close}>
            Close
          </Button>
        </div>
      ) : null}
      {requestsQuery.isError ? (
        <QueryErrorLine error={requestsQuery.error} what="payment requests" onRetry={() => void requestsQuery.refetch()} />
      ) : requests.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm" data-testid="payment-requests">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-medium">Sent</th>
                <th data-mobile-cell="title" className="py-2 pr-3 font-medium">Invoice</th>
                <th className="py-2 pr-3 font-medium">To</th>
                <th data-mobile-cell="amount" className="py-2 pr-3 text-right font-medium">Asked</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-3">{formatRegionalDate(r.sentAt)}</td>
                  <td className="py-1.5 pr-3">
                    <span className="whitespace-nowrap font-mono text-xs">{r.invoiceNumber}</span> <span className="text-muted-foreground">{r.customerName}</span>
                  </td>
                  <td className="py-1.5 pr-3">{r.recipient}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(r.amount)}</td>
                  <td className="py-1.5 pr-3">
                    <StatusPill tone={r.status === 'OPEN' ? 'warning' : r.status === 'PAID' ? 'success' : 'destructive'}>{r.status === 'OPEN' ? 'Waiting' : r.status === 'PAID' ? 'Paid' : 'Cancelled'}</StatusPill>
                  </td>
                  <td className="py-1.5 text-right">
                    {canSend && r.status === 'OPEN' ? (
                      <Button aria-label={`Cancel request for ${r.invoiceNumber}`} size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => void onCancel(r)}>
                        Cancel
                      </Button>
                    ) : null}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState compact title="No payment requests yet." />
      )}
    </section>
  );
}

const lateFeeSummary = (s: LateFeePreview['settings']) => {
  const parts = [Number(s.fixed) > 0 ? formatAmount(s.fixed) : null, Number(s.annualPercent) > 0 ? `${Number(s.annualPercent)}% a year on what is open` : null].filter(Boolean);
  if (!parts.length) return 'No late fee is set up.';
  return `${parts.join(' plus ')}, from ${s.graceDays} day${s.graceDays === 1 ? '' : 's'} after the due date; GST ${Number(s.gstRate)}%. At most once every 30 days per invoice.`;
};

/** Late fees: overdue invoices and their fee today; charging one makes a debit note against the invoice. */
function LateFees({ canSend, canEditSettings }: { canSend: boolean; canEditSettings: boolean }) {
  const { data: preview, isError: previewFailed, error: previewError } = useLateFeePreview();
  // 400/409: the books are not set up yet, an expected state rather than a failure.
  const previewStatus = (previewError as { response?: { status?: number } } | null)?.response?.status;
  const booksNotReady = previewFailed && (previewStatus === 400 || previewStatus === 409);
  const chargesQuery = useLateFees();
  const charges = chargesQuery.data ?? [];
  const charge = useChargeLateFees();
  const [picked, setPicked] = useState<Set<string>>(new Set());
  const [outcome, setOutcome] = useState<LateFeeOutcome | null>(null);
  const due = (preview?.rows ?? []).filter((r) => r.eligible);
  const toggle = (id: string) =>
    setPicked((prev) => {
      const next = new Set(prev);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  const allPicked = due.length > 0 && due.every((r) => picked.has(r.invoiceId));

  const onCharge = () =>
    charge.mutate([...picked], {
      onSuccess: (r) => {
        toast.success(`Late fees charged: ${r.charged}${r.skipped ? `, skipped: ${r.skipped}` : ''}${r.failed ? `, failed: ${r.failed}` : ''}`);
        setOutcome(r);
        setPicked(new Set());
      },
      onError: (e) => toast.error(getApiErrorMessage(e, 'Could not charge the late fees')),
    });

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="late-fees-heading">
      <h2 id="late-fees-heading" className="font-semibold">
        Late fees
      </h2>
      {preview ? (
        canEditSettings ? (
          <LateFeeSettings key={JSON.stringify(preview.settings)} settings={preview.settings} />
        ) : (
          <p className="text-sm text-muted-foreground">{lateFeeSummary(preview.settings)}</p>
        )
      ) : null}

      {booksNotReady ? (
        <p className="text-sm text-muted-foreground" data-testid="late-fees-unavailable">
          Late fees are set and charged once the books are set up.{' '}
          <Link to="/accounting/setup" className="font-medium text-primary hover:underline">
            Go to books setup
          </Link>
        </p>
      ) : previewFailed ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(previewError, 'Could not load the overdue invoices.')}
        </p>
      ) : preview?.rows.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[44rem] text-sm" data-testid="late-fee-preview">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="w-8 py-2 pr-2">
                  {canSend ? (
                    <input
                      type="checkbox"
                      aria-label="Pick every invoice due a late fee"
                      checked={allPicked}
                      disabled={!due.length}
                      onChange={() => setPicked(allPicked ? new Set() : new Set(due.map((r) => r.invoiceId)))}
                    />
                  ) : null}
                </th>
                <th data-mobile-cell="title" className="py-2 pr-3 font-medium">Invoice</th>
                <th className="py-2 pr-3 font-medium">Customer</th>
                <th className="py-2 pr-3 font-medium">Due</th>
                <th className="py-2 pr-3 text-right font-medium">Days overdue</th>
                <th data-mobile-cell="amount" className="py-2 pr-3 text-right font-medium">Open</th>
                <th className="py-2 pr-3 font-medium">Late fee today</th>
              </tr>
            </thead>
            <tbody>
              {preview.rows.map((r) => (
                <tr key={r.invoiceId} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-2">
                    {canSend && r.eligible ? <input type="checkbox" aria-label={`Charge ${r.invoiceNumber}`} checked={picked.has(r.invoiceId)} onChange={() => toggle(r.invoiceId)} /> : null}
                  </td>
                  <td className="whitespace-nowrap py-1.5 pr-3 font-mono text-xs">{r.invoiceNumber}</td>
                  <td className="py-1.5 pr-3">{r.customerName}</td>
                  <td className="py-1.5 pr-3">{r.dueDate ? formatDate(r.dueDate) : '—'}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{r.daysOverdue}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(r.open)}</td>
                  <td className={cn('py-1.5 pr-3', !r.eligible && 'text-muted-foreground')}>{r.eligible ? <span className="tabular-nums">{formatAmount(r.fee)} + GST</span> : r.reason}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : (
        <EmptyState compact title="No overdue invoices." />
      )}
      {canSend && due.length ? (
        <Button onClick={onCharge} disabled={!picked.size || charge.isPending}>
          {charge.isPending ? 'Charging…' : `Charge late fees (${picked.size})`}
        </Button>
      ) : null}
      {outcome && outcome.results.some((r) => r.status !== 'CHARGED') ? (
        <ul className="space-y-1 text-sm" data-testid="late-fee-outcome">
          {outcome.results
            .filter((r) => r.status !== 'CHARGED')
            .map((r) => (
              <li key={r.invoiceId} className={STATUS_CLASS[r.status]}>
                {r.invoiceNumber ?? r.invoiceId}: {r.status === 'SKIPPED' ? 'skipped' : 'failed'} — {r.detail}
              </li>
            ))}
        </ul>
      ) : null}

      {chargesQuery.isError ? <QueryErrorLine error={chargesQuery.error} what="late fees charged" onRetry={() => void chargesQuery.refetch()} /> : null}
      {charges.length ? (
        <div className="overflow-x-auto">
          <h3 className="mb-1 text-sm font-medium">Charged</h3>
          <table className="w-full min-w-[40rem] text-sm" data-testid="late-fee-charges">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-medium">Charged on</th>
                <th data-mobile-cell="title" className="py-2 pr-3 font-medium">Invoice</th>
                <th className="py-2 pr-3 font-medium">Debit note</th>
                <th className="py-2 pr-3 text-right font-medium">Days overdue</th>
                <th className="py-2 pr-3 text-right font-medium">Fee</th>
                <th data-mobile-cell="amount" className="py-2 pr-3 text-right font-medium">With GST</th>
              </tr>
            </thead>
            <tbody>
              {charges.map((c) => (
                <tr key={c.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-3">{formatDate(c.chargedOn)}</td>
                  <td className="py-1.5 pr-3">
                    <span className="whitespace-nowrap font-mono text-xs">{c.invoiceNumber}</span> <span className="text-muted-foreground">{c.customerName}</span>
                  </td>
                  <td className="py-1.5 pr-3 font-mono text-xs">
                    {c.debitNoteNumber}
                    {c.debitNoteStatus === 'VOID' ? <span className="ml-1 font-sans text-muted-foreground">(void)</span> : null}
                  </td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{c.daysOverdue}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(c.fee)}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(c.total)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      ) : null}
    </section>
  );
}

const numberInput = (value: string) => String(Number(value));

function LateFeeSettings({ settings }: { settings: LateFeePreview['settings'] }) {
  const [fixed, setFixed] = useState(numberInput(settings.fixed));
  const [percent, setPercent] = useState(numberInput(settings.annualPercent));
  const [grace, setGrace] = useState(String(settings.graceDays));
  const [gst, setGst] = useState(numberInput(settings.gstRate));
  const update = useUpdateBooksSettings();
  const invalid =
    [fixed, percent, grace, gst].some((v) => v.trim() === '' || Number.isNaN(Number(v))) || Number(percent) > 100 || Number(gst) > 28 || Number(grace) > 365 || !Number.isInteger(Number(grace));
  const changed = fixed !== numberInput(settings.fixed) || percent !== numberInput(settings.annualPercent) || grace !== String(settings.graceDays) || gst !== numberInput(settings.gstRate);
  const save = () =>
    update.mutate(
      { lateFeeFixed: Number(fixed), lateFeeAnnualPercent: Number(percent), lateFeeGraceDays: Number(grace), lateFeeGstRate: Number(gst) },
      { onSuccess: () => toast.success('Late fee saved'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save the late fee')) },
    );
  return (
    <div className="space-y-2" data-testid="late-fee-settings">
      <p className="text-sm text-muted-foreground">{lateFeeSummary(settings)}</p>
      <div className="m-fields flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>Fixed fee</span>
          <Input aria-label="Late fee fixed amount" inputMode="decimal" className="w-28" value={fixed} onChange={onAmount(setFixed)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Interest (% a year)</span>
          <Input aria-label="Late fee yearly interest" inputMode="decimal" className="w-28" value={percent} onChange={onAmount(setPercent)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>Grace days</span>
          <Input aria-label="Late fee grace days" inputMode="numeric" className="w-24" value={grace} onChange={onAmount(setGrace)} />
        </label>
        <label className="space-y-1 text-sm">
          <span className={caption}>GST %</span>
          <Input aria-label="Late fee GST rate" inputMode="decimal" className="w-24" value={gst} onChange={onAmount(setGst)} />
        </label>
        <Button size="sm" variant="outline" onClick={save} disabled={!changed || invalid || update.isPending}>
          {update.isPending ? 'Saving…' : 'Save'}
        </Button>
      </div>
    </div>
  );
}

export default CollectionsPage;

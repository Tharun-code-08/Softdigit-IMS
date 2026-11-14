import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import {
  downloadStatementPdf,
  type PaymentRequest,
  useCancelPaymentRequest,
  usePaymentRequests,
  useRequestPayment,
  useRunStatements,
  useStatementRun,
  useStatementRuns,
} from '@/hooks/accounting/use-collections';
import { formatAmount } from '@/hooks/accounting/use-journal-entries';
import { useCustomers } from '@/hooks/use-customers';
import { useInvoices } from '@/hooks/use-invoices';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './AccountingHomePage';
import { selectClass } from './StatementTable';

const caption = 'block text-xs font-medium text-muted-foreground';
const STATUS_CLASS: Record<string, string> = {
  SENT: 'text-emerald-700 dark:text-emerald-300',
  PAID: 'text-emerald-700 dark:text-emerald-300',
  SKIPPED: 'text-muted-foreground',
  CANCELLED: 'text-muted-foreground',
  FAILED: 'text-destructive',
  OPEN: 'text-amber-700 dark:text-amber-300',
};

/** Getting paid: customer statements (one, or emailed to every customer) and payment requests. */
export function CollectionsPage() {
  const canSend = hasPermission(useAuthStore((s) => s.user), 'accounting:post');
  return (
    <div className="space-y-6">
      <PageHeader title="Statements and payment requests" description="Send customers their statements, and ask them to pay invoices" />
      <Statements canSend={canSend} />
      <PaymentRequests canSend={canSend} />
    </div>
  );
}

function Statements({ canSend }: { canSend: boolean }) {
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [customerId, setCustomerId] = useState('');
  const [selected, setSelected] = useState<string | null>(null);
  const customers = useCustomers(undefined, { fetchAll: true });
  const { data: runs = [] } = useStatementRuns();
  const { data: run } = useStatementRun(selected);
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
      <div className="flex flex-wrap items-end gap-3">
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
      <div className="flex flex-wrap items-end gap-3">
        <label className="space-y-1 text-sm">
          <span className={caption}>One customer</span>
          <select aria-label="Statement customer" className={cn(selectClass, 'w-64')} value={customerId} onChange={(e) => setCustomerId(e.target.value)}>
            <option value="">Choose…</option>
            {(customers.data ?? []).map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerName}
              </option>
            ))}
          </select>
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

      {runs.length ? (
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
                <tr key={r.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-3">{new Date(r.createdAt).toLocaleString()}</td>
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
        <p className="text-sm text-muted-foreground">No statement runs yet.</p>
      )}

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
  const { data: requests = [] } = usePaymentRequests();
  const { data: invoices = [] } = useInvoices();
  const request = useRequestPayment();
  const cancel = useCancelPaymentRequest();
  const [invoiceId, setInvoiceId] = useState('');
  const [amount, setAmount] = useState('');
  const [message, setMessage] = useState('');
  const openOf = (inv: (typeof invoices)[number]) => Number(inv.totalValue) - Number(inv.paidValue ?? 0) - Number(inv.creditedValue ?? 0);
  const open = invoices.filter((inv) => (inv.status === 'ISSUED' || inv.status === 'PARTIALLY_PAID') && openOf(inv) > 0);

  const send = () =>
    request.mutate(
      { invoiceId, amount: amount ? Number(amount) : undefined, message: message.trim() || undefined },
      {
        onSuccess: (r) => {
          toast.success(`Payment request for ${r.invoiceNumber} sent to ${r.recipient}`);
          setInvoiceId('');
          setAmount('');
          setMessage('');
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not send the payment request')),
      },
    );

  const onCancel = (r: PaymentRequest) =>
    cancel.mutate(r.id, { onSuccess: () => toast.success('Payment request cancelled'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not cancel')) });

  return (
    <section className="space-y-3 rounded-xl border border-border bg-card p-4" aria-labelledby="requests-heading">
      <h2 id="requests-heading" className="font-semibold">
        Payment requests
      </h2>
      {canSend ? (
        <div className="flex flex-wrap items-end gap-3" data-testid="payment-request-form">
          <label className="space-y-1 text-sm">
            <span className={caption}>Invoice</span>
            <select aria-label="Invoice to request" className={cn(selectClass, 'w-72')} value={invoiceId} onChange={(e) => setInvoiceId(e.target.value)}>
              <option value="">Choose an open invoice…</option>
              {open.map((inv) => (
                <option key={inv.id} value={inv.id}>
                  {inv.invoiceNumber} · {inv.customer?.customerName ?? ''} · {formatAmount(openOf(inv))}
                </option>
              ))}
            </select>
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Amount (blank: all that is open)</span>
            <Input aria-label="Amount to request" inputMode="decimal" className="w-40" value={amount} onChange={(e) => setAmount(e.target.value.replace(/[^0-9.]/g, ''))} />
          </label>
          <label className="space-y-1 text-sm">
            <span className={caption}>Message</span>
            <Input aria-label="Request message" className="w-72" placeholder="How to pay: UPI, bank details…" maxLength={1000} value={message} onChange={(e) => setMessage(e.target.value)} />
          </label>
          <Button onClick={send} disabled={!invoiceId || request.isPending}>
            {request.isPending ? 'Sending…' : 'Send request'}
          </Button>
        </div>
      ) : null}
      {requests.length ? (
        <div className="overflow-x-auto">
          <table className="w-full min-w-[40rem] text-sm" data-testid="payment-requests">
            <thead className="border-b border-border text-left text-xs text-muted-foreground">
              <tr>
                <th className="py-2 pr-3 font-medium">Sent</th>
                <th className="py-2 pr-3 font-medium">Invoice</th>
                <th className="py-2 pr-3 font-medium">To</th>
                <th className="py-2 pr-3 text-right font-medium">Asked</th>
                <th className="py-2 pr-3 font-medium">Status</th>
                <th className="py-2" />
              </tr>
            </thead>
            <tbody>
              {requests.map((r) => (
                <tr key={r.id} className="border-b border-border/60 last:border-0">
                  <td className="py-1.5 pr-3">{new Date(r.sentAt).toLocaleDateString()}</td>
                  <td className="py-1.5 pr-3">
                    <span className="font-mono text-xs">{r.invoiceNumber}</span> <span className="text-muted-foreground">{r.customerName}</span>
                  </td>
                  <td className="py-1.5 pr-3">{r.recipient}</td>
                  <td className="py-1.5 pr-3 text-right tabular-nums">{formatAmount(r.amount)}</td>
                  <td className={cn('py-1.5 pr-3', STATUS_CLASS[r.status])}>{r.status === 'OPEN' ? 'Waiting' : r.status === 'PAID' ? 'Paid' : 'Cancelled'}</td>
                  <td className="py-1.5 text-right">
                    {canSend && r.status === 'OPEN' ? (
                      <Button size="sm" variant="ghost" disabled={cancel.isPending} onClick={() => onCancel(r)}>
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
        <p className="text-sm text-muted-foreground">No payment requests yet.</p>
      )}
    </section>
  );
}

export default CollectionsPage;

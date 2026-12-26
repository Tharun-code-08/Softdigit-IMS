import { useQuery } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { buttonClass } from '@/components/ui/button';
import { DataTable, type Column } from '@/components/ui/DataTable';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { planLabel } from '@/lib/enterprise-api';
import { day, lifecycleApi, paise, saveFile, type TenantBilling } from '@/lib/lifecycle-api';
import type { BillingPayment, StatusLine } from '@/lib/money-api';
import { BankTransferDialog } from './BankTransferDialog';
import { PeriodDialog } from './PeriodDialog';
import { RefundDialog } from './RefundDialog';
import { formatDateTime } from '@/lib/format';

type Invoice = TenantBilling['invoices'][number];
type Payment = TenantBilling['payments'][number];

const PAYMENT_TONE: Record<string, 'success' | 'danger' | 'warning' | 'neutral'> = { paid: 'success', failed: 'danger', refunded: 'warning', partially_refunded: 'warning' };
const STATUS_WORDS: Record<string, string> = { partially_refunded: 'part refunded', created: 'checkout opened' };
const SOURCE_WORDS: Record<string, string> = { 'razorpay-webhook': 'Razorpay', 'control-center': 'Control Center', offline: 'bank transfer', browser: 'checkout' };
const words = (status: string) => STATUS_WORDS[status] ?? status.replace(/_/g, ' ');

/** What the payment's status reads as, with refunds: "paid", "part refunded", "refunded". */
function paymentState(p: Payment): string {
  const refunded = p.refundedPaise ?? 0;
  if (p.status === 'paid' && refunded >= p.amountPaise && refunded > 0) return 'refunded';
  if (p.status === 'paid' && refunded > 0) return 'partially_refunded';
  return p.status;
}

function History({ lines }: { lines: StatusLine[] }) {
  if (lines.length === 0) return <span className="text-slate-400">—</span>;
  return (
    <details className="max-w-[15rem] text-xs">
      <summary className="cursor-pointer text-slate-700">
        {lines.length} step{lines.length === 1 ? '' : 's'}
      </summary>
      <ol className="mt-1 space-y-0.5 text-slate-600">
        {lines.map((line, i) => (
          <li key={`${line.at}-${i}`}>
            {formatDateTime(line.at)}: {words(line.status)}
            {line.amountPaise ? ` ${paise(line.amountPaise)}` : ''} · {SOURCE_WORDS[line.source] ?? line.source}
            {line.reference ? <span className="font-mono"> · {line.reference}</span> : null}
          </li>
        ))}
      </ol>
    </details>
  );
}

/**
 * One tenant's invoices and payments (release 13: refunds, how each was paid, every status it went through, credit
 * notes, and the paid period). Looking never creates an invoice. Refunds are recorded here after they are made in
 * Razorpay or by bank transfer; the Control Center never sends money.
 */
export function TenantBillingPage() {
  const { companyId = '' } = useParams();
  const toast = useToast();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const [refunding, setRefunding] = useState<Payment | null>(null);
  const [period, setPeriod] = useState(false);
  const billing = useQuery({ queryKey: ['tenant', companyId, 'billing'], queryFn: () => lifecycleApi.billing(companyId) });
  const sub = billing.data?.subscription;
  const creditNotesEnabled = billing.data?.creditNotesEnabled ?? false;
  const periodRunning = Boolean(sub && sub.subscriptionPlan !== 'TRIAL' && sub.subscriptionStatus === 'ACTIVE' && sub.subscriptionEndsAt && new Date(sub.subscriptionEndsAt).getTime() > Date.now());

  const download = async (invoice: Invoice) => {
    setDownloading(invoice.id);
    try {
      const file = await lifecycleApi.invoicePdf(companyId, invoice.id);
      saveFile(file.blob, file.filename);
    } catch (err) {
      toast.show(`Could not download ${invoice.invoiceNumber}: ${errorMessage(err)}`, 'error');
    } finally {
      setDownloading(null);
    }
  };

  const invoiceColumns: Column<Invoice>[] = [
    {
      key: 'number',
      header: 'Number',
      cell: (i) => (
        <span>
          <span className="font-mono text-xs">{i.invoiceNumber}</span>
          {i.documentType === 'CREDIT_NOTE' && (
            <span className="block text-xs text-slate-500">
              Credit note{i.relatedInvoiceNumber ? ` against ${i.relatedInvoiceNumber}` : ''}
              {i.reason ? ` · ${i.reason}` : ''}
            </span>
          )}
        </span>
      ),
    },
    { key: 'issued', header: 'Issued', className: 'text-slate-600', cell: (i) => day(i.issuedAt) },
    { key: 'plan', header: 'Plan', cell: (i) => `${planLabel(i.plan)}${i.billingCycle ? ` · ${i.billingCycle.toLowerCase()}` : ''}` },
    { key: 'total', header: 'Total', className: 'text-right tabular-nums', cell: (i) => (i.documentType === 'CREDIT_NOTE' ? `− ${paise(i.totalPaise)}` : paise(i.totalPaise)) },
    { key: 'credited', header: 'Credited', className: 'text-right tabular-nums text-slate-600', cell: (i) => (i.creditedPaise ? paise(i.creditedPaise) : '—') },
    {
      key: 'pdf',
      header: <span className="sr-only">Download</span>,
      className: 'text-right',
      cell: (i) => (
        <button type="button" onClick={() => download(i)} disabled={downloading === i.id} className="text-sm text-slate-700 underline disabled:opacity-50" aria-label={`Download ${i.invoiceNumber} as PDF`}>
          {downloading === i.id ? 'Downloading…' : 'PDF'}
        </button>
      ),
    },
  ];

  const paymentColumns: Column<Payment>[] = [
    { key: 'when', header: 'Date', className: 'whitespace-nowrap text-slate-600', cell: (p) => day(p.consumedAt ?? p.createdAt) },
    { key: 'plan', header: 'Plan', cell: (p) => `${planLabel(p.plan)}${p.billingCycle ? ` · ${p.billingCycle.toLowerCase()}` : ''}${p.renewalAttempt ? ` · renewal try ${p.renewalAttempt}` : ''}` },
    {
      key: 'method',
      header: 'Paid by',
      className: 'text-slate-600',
      cell: (p) => (
        <span>
          {p.method === 'offline' ? 'Bank transfer' : p.method === 'razorpay' ? 'Razorpay' : (p.method ?? '—')}
          {p.failureReason ? <span className="block text-xs text-red-700">{p.failureReason}</span> : p.razorpayPaymentId ? <span className="block font-mono text-xs text-slate-500">{p.razorpayPaymentId}</span> : null}
        </span>
      ),
    },
    { key: 'amount', header: 'Amount', className: 'whitespace-nowrap text-right tabular-nums', cell: (p) => paise(p.amountPaise) },
    { key: 'refunded', header: 'Refunded', className: 'whitespace-nowrap text-right tabular-nums text-slate-600', cell: (p) => (p.refundedPaise ? paise(p.refundedPaise) : '—') },
    {
      key: 'status',
      header: 'Status',
      cell: (p) => {
        const state = paymentState(p);
        return <StatusBadge status={state.toUpperCase()} tone={PAYMENT_TONE[state] ?? 'neutral'} label={words(state)} />;
      },
    },
    { key: 'history', header: 'History', cell: (p) => <History lines={p.statusHistory ?? []} /> },
    {
      key: 'actions',
      header: <span className="sr-only">Actions</span>,
      className: 'text-right',
      cell: (p) =>
        (p.status === 'paid' || p.status === 'refunded') && p.method ? (
          <button type="button" className="whitespace-nowrap text-sm text-slate-700 underline" onClick={() => setRefunding(p)} aria-label={`${p.status === 'paid' ? 'Refund or credit' : 'Credit'} the payment of ${paise(p.amountPaise)} on ${day(p.consumedAt ?? p.createdAt)}`}>
            {p.status === 'paid' ? 'Refund…' : 'Credit note…'}
          </button>
        ) : null,
    },
  ];

  return (
    <section className="space-y-6">
      <PageHeader
        level={2}
        title="Billing"
        description="Invoices, credit notes and payments for this tenant. Refunds are made in Razorpay or by bank transfer, then recorded here; the Control Center never sends money."
        actions={
          <div className="flex flex-wrap gap-2">
            {periodRunning && (
              <button type="button" onClick={() => setPeriod(true)} className={buttonClass('secondary')}>
                End or shorten paid period…
              </button>
            )}
            <button type="button" onClick={() => setRecording(true)} className={buttonClass('secondary')}>
              Record bank transfer
            </button>
          </div>
        }
      />
      {sub && (
        <p className="text-sm text-slate-700">
          {planLabel(sub.subscriptionPlan)} · {sub.subscriptionStatus.toLowerCase()}
          {sub.subscriptionEndsAt ? ` · paid until ${day(sub.subscriptionEndsAt)}` : ''}
          {sub.complimentary ? ' · complimentary' : ''}
          {sub.pendingPlan ? ` · ${planLabel(sub.pendingPlan)} starts after it` : ''}
          {!creditNotesEnabled && <span className="ml-2 rounded bg-amber-50 px-1.5 py-0.5 text-xs text-amber-900">Credit notes off until the CA approves</span>}
        </p>
      )}
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">Invoices and credit notes</h3>
        <DataTable
          caption="Invoices and credit notes"
          columns={invoiceColumns}
          rows={billing.data?.invoices}
          rowKey={(i) => i.id}
          loading={billing.isPending}
          error={billing.error}
          onRetry={() => billing.refetch()}
          empty="No invoices yet. Invoices are issued when a payment is applied."
        />
        <p className="mt-1 text-xs text-slate-500">Each PDF download is recorded on the platform audit trail.</p>
      </div>
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">Payments (latest 50)</h3>
        <DataTable
          caption="Payments"
          columns={paymentColumns}
          rows={billing.data?.payments}
          rowKey={(p) => p.id}
          loading={billing.isPending}
          error={billing.error}
          onRetry={() => billing.refetch()}
          empty="No payments yet."
        />
      </div>
      {recording && <BankTransferDialog companyId={companyId} onClose={() => setRecording(false)} />}
      {refunding && <RefundDialog companyId={companyId} payment={refunding as BillingPayment} creditNotesEnabled={creditNotesEnabled} onClose={() => setRefunding(null)} />}
      {period && sub?.subscriptionEndsAt && <PeriodDialog companyId={companyId} endsAt={sub.subscriptionEndsAt} onClose={() => setPeriod(false)} />}
    </section>
  );
}

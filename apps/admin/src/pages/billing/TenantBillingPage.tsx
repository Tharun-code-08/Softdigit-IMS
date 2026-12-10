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
import { BankTransferDialog } from './BankTransferDialog';

type Invoice = TenantBilling['invoices'][number];
type Payment = TenantBilling['payments'][number];

const PAYMENT_TONE: Record<string, 'success' | 'danger' | 'warning' | 'neutral'> = { paid: 'success', failed: 'danger', refunded: 'warning' };

/** One tenant's invoices and payments. Read only: looking never creates an invoice. */
export function TenantBillingPage() {
  const { companyId = '' } = useParams();
  const toast = useToast();
  const [downloading, setDownloading] = useState<string | null>(null);
  const [recording, setRecording] = useState(false);
  const billing = useQuery({ queryKey: ['tenant', companyId, 'billing'], queryFn: () => lifecycleApi.billing(companyId) });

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
    { key: 'number', header: 'Invoice', cell: (i) => <span className="font-mono text-xs">{i.invoiceNumber}</span> },
    { key: 'issued', header: 'Issued', className: 'text-slate-600', cell: (i) => day(i.issuedAt) },
    { key: 'plan', header: 'Plan', cell: (i) => `${planLabel(i.plan)}${i.billingCycle ? ` · ${i.billingCycle.toLowerCase()}` : ''}` },
    { key: 'total', header: 'Total', className: 'text-right tabular-nums', cell: (i) => paise(i.totalPaise) },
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
    { key: 'when', header: 'Date', className: 'text-slate-600', cell: (p) => day(p.consumedAt ?? p.createdAt) },
    { key: 'plan', header: 'Plan', cell: (p) => `${planLabel(p.plan)}${p.billingCycle ? ` · ${p.billingCycle.toLowerCase()}` : ''}${p.renewalAttempt ? ` · renewal try ${p.renewalAttempt}` : ''}` },
    { key: 'amount', header: 'Amount', className: 'text-right tabular-nums', cell: (p) => paise(p.amountPaise) },
    { key: 'status', header: 'Status', cell: (p) => <StatusBadge status={p.status.toUpperCase()} tone={PAYMENT_TONE[p.status] ?? 'neutral'} label={p.status} /> },
    { key: 'detail', header: 'Detail', className: 'text-slate-600', cell: (p) => p.failureReason ?? (p.razorpayPaymentId ? <span className="font-mono text-xs">{p.razorpayPaymentId}</span> : '—') },
  ];

  return (
    <section className="space-y-6">
      <PageHeader
        level={2}
        title="Billing"
        description="Invoices and payments for this tenant. Refunds and retries are made in Razorpay, not here."
        actions={
          <button type="button" onClick={() => setRecording(true)} className={buttonClass('secondary')}>
            Record bank transfer
          </button>
        }
      />
      <div>
        <h3 className="mb-2 text-sm font-semibold text-slate-900">Invoices</h3>
        <DataTable
          caption="Invoices"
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
    </section>
  );
}

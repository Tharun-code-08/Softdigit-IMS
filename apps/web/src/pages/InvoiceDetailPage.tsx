import type { ReactNode } from 'react';
import { Link, useParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DocumentDetailLayout } from '@/components/documents/DocumentDetailLayout';
import { DocumentDetailActions } from '@/components/shared/DocumentDetailActions';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useInvoiceDetail, type InvoiceDetail } from '@/hooks/use-document-detail';
import { getApiErrorMessage } from '@/lib/api-error';

/** An invoice's page (apps plan S11a) at /invoices/:id: details, ledger, receipts and emails, with its related documents. */

const num = (v: string | number | null | undefined) => Number(v ?? 0);
const money = (v: string | number | null | undefined) => num(v).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const day = (iso?: string | null) => (iso ? new Date(iso).toLocaleDateString('en-IN', { day: '2-digit', month: 'short', year: 'numeric' }) : '—');

/** What is still owed: total less paid and credited, never below nil. */
export function openAmount(inv: Pick<InvoiceDetail, 'totalValue' | 'paidValue' | 'creditedValue'>): number {
  return Math.max(0, Math.round((num(inv.totalValue) - num(inv.paidValue) - num(inv.creditedValue)) * 100) / 100);
}

function Field({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="text-sm">{children}</dd>
    </div>
  );
}

function Related({ inv }: { inv: InvoiceDetail }) {
  const groups: { title: string; items: { key: string; to: string; label: string; note: string }[] }[] = [
    { title: 'Credit notes', items: inv.creditNotes.map((c) => ({ key: c.id, to: `/credit-notes/${c.id}`, label: c.creditNumber, note: `${day(c.creditDate)} · ${money(c.amount)} · ${c.status.toLowerCase()}` })) },
    { title: 'Debit notes', items: inv.debitNotes.map((d) => ({ key: d.id, to: `/invoices/${d.id}`, label: d.invoiceNumber, note: `${day(d.invoiceDate)} · ${money(d.totalValue)} · ${d.status.toLowerCase()}` })) },
    { title: 'E-way bills', items: inv.ewayBills.map((e) => ({ key: e.id, to: `/eway-bills?record=${e.id}`, label: e.ewayBillNumber, note: `${e.status.toLowerCase()}${e.validUpto ? ` · valid till ${day(e.validUpto)}` : ''}` })) },
  ].filter((g) => g.items.length > 0);
  if (!groups.length) return null;
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">Related documents</CardTitle></CardHeader>
      <CardContent className="grid gap-4 sm:grid-cols-3">
        {groups.map((g) => (
          <div key={g.title}>
            <h3 className="mb-1 text-xs font-semibold uppercase tracking-wide text-muted-foreground">{g.title}</h3>
            <ul className="space-y-1 text-sm" aria-label={g.title}>
              {g.items.map((i) => (
                <li key={i.key}>
                  <Link to={i.to} className="font-medium hover:underline">{i.label}</Link>
                  <span className="block text-xs text-muted-foreground">{i.note}</span>
                </li>
              ))}
            </ul>
          </div>
        ))}
      </CardContent>
    </Card>
  );
}

function Details({ inv }: { inv: InvoiceDetail }) {
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <dl className="grid gap-4 sm:grid-cols-4">
            <Field label="Customer">
              {inv.customer ? <Link to={`/customers?record=${inv.customerId}&app=accounting`} className="hover:underline">{inv.customer.customerName}</Link> : '—'}
            </Field>
            <Field label="Invoice date">{day(inv.invoiceDate)}</Field>
            <Field label="Due date">{day(inv.dueDate)}</Field>
            <Field label="Sales order">{inv.salesOrder ? <Link to={`/sales/${inv.salesOrder.id}`} className="hover:underline">{inv.salesOrder.soNumber}</Link> : '—'}</Field>
            {inv.againstInvoice ? (
              <Field label="Debit note on">
                <Link to={`/invoices/${inv.againstInvoice.id}`} className="hover:underline">{inv.againstInvoice.invoiceNumber}</Link>
              </Field>
            ) : null}
            <Field label="Total">{inv.currency && inv.currency !== 'INR' ? `${inv.currency} ` : ''}{money(inv.totalValue)}</Field>
            <Field label="Paid">{money(inv.paidValue)}</Field>
            <Field label="Credited">{money(inv.creditedValue)}</Field>
            <Field label="Still owed"><span data-testid="invoice-open" className="font-semibold">{money(openAmount(inv))}</span></Field>
            {inv.einvoice ? (
              <Field label="E-invoice">
                <span className="break-all font-mono text-xs" title={inv.einvoice.irn ?? undefined}>{inv.einvoice.irn ?? inv.einvoice.status.toLowerCase()}</span>
              </Field>
            ) : null}
          </dl>
          {inv.remarks ? <p className="mt-4 text-sm text-muted-foreground">{inv.remarks}</p> : null}
        </CardContent>
      </Card>
      {inv.items?.length ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Lines</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                <tr><th className="px-3 py-2">#</th><th className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">Taxable</th><th className="px-3 py-2 text-right">Amount</th></tr>
              </thead>
              <tbody>
                {inv.items.map((it) => (
                  <tr key={it.id} className="border-b last:border-0">
                    <td className="px-3 py-2">{it.lineNo}</td>
                    <td className="px-3 py-2">{it.description}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(it.quantity)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(it.unitPrice)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(it.taxableValue)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(it.lineValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}
      <Related inv={inv} />
    </div>
  );
}

function Payments({ inv }: { inv: InvoiceDetail }) {
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        {inv.payments.length === 0 ? (
          <p className="px-6 py-4 text-sm text-muted-foreground">No receipts yet.</p>
        ) : (
          <table className="w-full text-sm" data-testid="invoice-payments">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">Receipt</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Method</th><th className="px-3 py-2 text-right">Amount</th></tr>
            </thead>
            <tbody>
              {inv.payments.map((p) => (
                <tr key={p.id} className="border-b last:border-0">
                  <td className="px-3 py-2"><Link to={`/payments?record=${p.id}`} className="hover:underline">{p.receiptNumber}</Link></td>
                  <td className="px-3 py-2">{day(p.receiptDate)}</td>
                  <td className="px-3 py-2">{p.method ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{money(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export function InvoiceDetailPage() {
  const { id } = useParams();
  const q = useInvoiceDetail(id);
  const inv = q.data;
  const isDebit = inv?.kind === 'DEBIT_NOTE';
  return (
    <AppLayout active="Invoices">
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(q.error, 'Could not open this invoice.')}</p> : null}
      {inv ? (
        <DocumentDetailLayout
          title={inv.invoiceNumber}
          description={`${isDebit ? 'Debit note' : 'Invoice'} for ${inv.customer?.customerName ?? 'a customer'}`}
          badges={
            <>
              <Badge variant="outline">{inv.status.replace(/_/g, ' ').toLowerCase()}</Badge>
              {isDebit ? <Badge variant="warning">Debit note</Badge> : null}
            </>
          }
          actions={<DocumentDetailActions kind="invoice" id={inv.id} showHistory={false} canSend={inv.status !== 'VOID'} />}
          back={{ to: '/invoices', label: 'Customer bills' }}
          details={<Details inv={inv} />}
          payments={<Payments inv={inv} />}
          emails={{ kind: 'invoice', id: inv.id }}
          ledger={{ sourceType: 'INVOICE', sourceId: inv.id }}
        />
      ) : null}
    </AppLayout>
  );
}

export default InvoiceDetailPage;

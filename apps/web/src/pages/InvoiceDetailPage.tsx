import { useState } from 'react';
import { Link, useParams, useNavigate } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { DocumentDetailLayout } from '@/components/documents/DocumentDetailLayout';
import { Field, day, money, num } from '@/components/documents/detail-fields';
import { DimensionsField } from '@/components/accounting/DocumentDimensionFields';
import { DocumentDetailActions } from '@/components/shared/DocumentDetailActions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUpdateExportDetails } from '@/hooks/use-invoices';
import { countryName, invoiceTypeLabel, isExport } from '@/lib/gst-invoice-type';
import { namesSaleType } from '@/lib/casual-parties';
import { formatPlaceOfSupply } from '@/lib/gst-states';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useInvoiceDetail, type InvoiceDetail } from '@/hooks/use-document-detail';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';

/** An invoice's page (apps plan S11a) at /invoices/:id: details, ledger, receipts and emails, with its related documents. */


/** A status as words in sentence case ('PARTIALLY_PAID' → 'Partially paid'). */
const sentenceCase = (status: string) => {
  const words = status.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
};

/** What is still owed: total less paid and credited, never below nil. */
export function openAmount(inv: Pick<InvoiceDetail, 'totalValue' | 'paidValue' | 'creditedValue'>): number {
  return Math.max(0, Math.round((num(inv.totalValue) - num(inv.paidValue) - num(inv.creditedValue)) * 100) / 100);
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
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Field label="Customer">
              {inv.walkInName ? (
                // A walk-in buyer: their own name and mobile number (booked to the plant's walk-in customer).
                <>
                  {inv.walkInName}
                  <span className="block text-xs text-muted-foreground">{[namesSaleType(inv.walkInName) ? null : 'Walk-in customer', inv.walkInPhone].filter(Boolean).join(' · ')}</span>
                </>
              ) : inv.customer ? (
                <Link to={`/customers?record=${inv.customerId}`} className="hover:underline">{inv.customer.customerName}</Link>
              ) : (
                '—'
              )}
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
            {inv.placeOfSupply ? <Field label="Place of supply">{formatPlaceOfSupply(inv.placeOfSupply)}</Field> : null}
            {inv.invoiceType && inv.invoiceType !== 'REGULAR' ? <Field label="GST treatment">{invoiceTypeLabel(inv.invoiceType)}</Field> : null}
            {inv.lut ? <Field label="Letter of undertaking">{inv.lut.referenceNumber} ({inv.lut.financialYear})</Field> : null}
            <DimensionsField dimensions={inv.dimensions} />
            {inv.einvoice ? (
              <Field label="E-invoice">
                <span className="break-all font-mono text-xs" title={inv.einvoice.irn ?? undefined}>{inv.einvoice.irn ?? inv.einvoice.status.toLowerCase()}</span>
              </Field>
            ) : null}
          </dl>
          {inv.remarks ? <p className="mt-4 text-sm text-muted-foreground">{inv.remarks}</p> : null}
        </CardContent>
      </Card>
      {isExport(inv.invoiceType) ? <ExportCard inv={inv} /> : null}
      {inv.items?.length ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Lines</CardTitle></CardHeader>
          <CardContent className="overflow-x-auto p-0">
            <table className="w-full text-sm">
              <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                <tr><th data-mobile-cell="hide" className="px-3 py-2">#</th><th data-mobile-cell="title" className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">Taxable</th><th data-mobile-cell="amount" className="px-3 py-2 text-right">Amount</th></tr>
              </thead>
              <tbody>
                {inv.items.map((it) => (
                  <tr key={it.id} className="border-b last:border-0">
                    <td className="px-3 py-2 tabular-nums">{it.lineNo}</td>
                    <td className="px-3 py-2">{it.description}</td>
                    <td className="px-3 py-2 text-right tabular-nums">
                      {it.entryUom ? (
                        <>
                          {num(it.entryQuantity ?? 0)} {it.entryUom}
                          <span className="block text-[11px] text-muted-foreground">= {num(it.quantity)} {it.uom ?? ''}</span>
                        </>
                      ) : (
                        num(it.quantity)
                      )}
                    </td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(it.entryUom ? (it.entryRate ?? it.unitPrice) : it.unitPrice)}</td>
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

/**
 * An export's country, port and shipping bill (slice 9.3): GSTR-1 table 6A reports them, and customs often give the
 * shipping bill after the invoice, so they can be added here; nothing in the books changes.
 */
function ExportCard({ inv }: { inv: InvoiceDetail }) {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'billing:write') || hasPermission(user, 'shop:write');
  const save = useUpdateExportDetails(inv.id);
  const [editing, setEditing] = useState(false);
  const [form, setForm] = useState({ exportPortCode: inv.exportPortCode ?? '', shippingBillNumber: inv.shippingBillNumber ?? '', shippingBillDate: inv.shippingBillDate?.slice(0, 10) ?? '' });
  const live = inv.status !== 'VOID' && inv.status !== 'DRAFT';
  return (
    <Card data-testid="invoice-export">
      <CardHeader className="flex flex-row items-center justify-between pb-2">
        <CardTitle className="text-base">Export</CardTitle>
        {canEdit && live && !editing ? (
          <Button size="sm" variant="outline" onClick={() => setEditing(true)}>
            {inv.shippingBillNumber ? 'Change port or shipping bill' : 'Add port and shipping bill'}
          </Button>
        ) : null}
      </CardHeader>
      <CardContent>
        {!editing ? (
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
            <Field label="Country of destination">{inv.exportCountry ? `${countryName(inv.exportCountry)} (${inv.exportCountry})` : '—'}</Field>
            <Field label="Port code">{inv.exportPortCode ?? '—'}</Field>
            <Field label="Shipping bill">{inv.shippingBillNumber ?? '—'}</Field>
            <Field label="Shipping bill date">{day(inv.shippingBillDate)}</Field>
          </dl>
        ) : (
          <form
            className="grid gap-3 max-md:grid-cols-2 max-md:items-end sm:grid-cols-4 sm:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              save.mutate(form, {
                onSuccess: () => {
                  toast.success('Export details saved');
                  setEditing(false);
                },
                onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save the export details')),
              });
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="export-port">Port code</Label>
              <Input id="export-port" maxLength={6} placeholder="e.g. INMAA1" value={form.exportPortCode} onChange={(e) => setForm((f) => ({ ...f, exportPortCode: e.target.value.toUpperCase() }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="export-sb">Shipping bill number</Label>
              <Input id="export-sb" inputMode="numeric" maxLength={7} value={form.shippingBillNumber} onChange={(e) => setForm((f) => ({ ...f, shippingBillNumber: e.target.value.replace(/\D/g, '') }))} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="export-sb-date">Shipping bill date</Label>
              <Input id="export-sb-date" type="date" value={form.shippingBillDate} onChange={(e) => setForm((f) => ({ ...f, shippingBillDate: e.target.value }))} />
            </div>
            <div className="flex gap-2">
              <Button size="sm" type="submit" disabled={save.isPending}>
                Save
              </Button>
              <Button size="sm" type="button" variant="ghost" onClick={() => setEditing(false)}>
                Cancel
              </Button>
            </div>
          </form>
        )}
      </CardContent>
    </Card>
  );
}

function Payments({ inv }: { inv: InvoiceDetail }) {
  const navigate = useNavigate();
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        {inv.payments.length === 0 ? (
          <p className="px-6 py-4 text-sm text-muted-foreground">No receipts yet.</p>
        ) : (
          <table className="w-full text-sm" data-testid="invoice-payments">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">Receipt</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Method</th><th data-mobile-cell="amount" className="px-3 py-2 text-right">Amount</th></tr>
            </thead>
            <tbody>
              {inv.payments.map((p) => (
                <tr key={p.id} className="border-b last:border-0" {...rowOpenProps(() => navigate(`/payments/${p.id}`))}>
                  <td className="whitespace-nowrap px-3 py-2"><Link to={`/payments/${p.id}`} className="hover:underline">{p.receiptNumber}</Link>{p.reversedAt ? <Badge variant="destructive" className="ml-2">Reversed</Badge> : null}</td>
                  <td className="whitespace-nowrap px-3 py-2">{day(p.receiptDate)}</td>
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
          description={`${isDebit ? 'Debit note' : 'Invoice'} for ${inv.walkInName ?? inv.customer?.customerName ?? 'a customer'}`}
          badges={
            <>
              <Badge variant="outline">{sentenceCase(inv.status)}</Badge>
              {isDebit ? <Badge variant="warning">Debit note</Badge> : null}
              {inv.invoiceType && inv.invoiceType !== 'REGULAR' ? <Badge variant="outline">{invoiceTypeLabel(inv.invoiceType)}</Badge> : null}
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

import { useState } from 'react';
import { Link, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { DocumentDetailLayout } from '@/components/documents/DocumentDetailLayout';
import { Field, day, money, num } from '@/components/documents/detail-fields';
import { DimensionsField } from '@/components/accounting/DocumentDimensionFields';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { downloadCreditNotePdf } from '@/hooks/use-credit-notes';
import { useCreditNoteDetail } from '@/hooks/use-document-detail';
import { getApiErrorMessage } from '@/lib/api-error';
import { PaperSizeToggle } from '@/components/shared/PaperSizeToggle';
import { ComposeEmailDialog } from '@/components/shared/ComposeEmailDialog';
import { useInvoicePaperSize, type PaperSize } from '@/hooks/use-invoice-paper';

/** A credit note's page (apps plan S11a) at /credit-notes/:id: details and ledger, with its invoice and return. */


export function CreditNoteDetailPage() {
  const { id } = useParams();
  const q = useCreditNoteDetail(id);
  // Credit notes print on the company's invoice paper; this download can pick the other size.
  const companyPaper = useInvoicePaperSize();
  const [paperChoice, setPaperChoice] = useState<PaperSize | null>(null);
  const [composeOpen, setComposeOpen] = useState(false);
  const note = q.data;
  const tax = note ? num(note.cgstAmount) + num(note.sgstAmount) + num(note.igstAmount) + num(note.cessAmount) : 0;

  return (
    <AppLayout active="Invoices">
      {note && composeOpen ? <ComposeEmailDialog kind="credit-note" id={note.id} open={composeOpen} onOpenChange={setComposeOpen} /> : null}
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(q.error, 'Could not open this credit note.')}</p> : null}
      {note ? (
        <DocumentDetailLayout
          title={note.creditNumber}
          description={`Credit note for ${note.customer?.customerName ?? 'a customer'}`}
          badges={<Badge variant={note.status === 'VOID' ? 'destructive' : 'outline'}>{note.status.charAt(0) + note.status.slice(1).replace(/_/g, ' ').toLowerCase()}</Badge>}
          actions={
            <div className="flex flex-wrap gap-2 max-md:grid max-md:w-full max-md:grid-cols-2 max-md:[&>:last-child:nth-child(odd)]:col-span-2">
              <PaperSizeToggle value={paperChoice ?? companyPaper} onChange={setPaperChoice} label="Paper size for this PDF" />
              <Button variant="outline" size="sm" onClick={() => downloadCreditNotePdf(note.id, note.creditNumber, paperChoice ?? undefined).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the PDF')))}>
                Download PDF
              </Button>
              {note.status !== 'VOID' ? (
                <Button size="sm" onClick={() => setComposeOpen(true)}>
                  Email to customer
                </Button>
              ) : null}
            </div>
          }
          back={{ to: '/credit-notes', label: 'Credit notes' }}
          ledger={{ sourceType: 'CREDIT_NOTE', sourceId: note.id }}
          details={
            <div className="space-y-4">
              <Card>
                <CardContent className="pt-6">
                  <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                    <Field label="Customer">
                      {note.customer ? <Link to={`/customers?record=${note.customerId}`} className="hover:underline">{note.customer.customerName}</Link> : '—'}
                    </Field>
                    <Field label="Date">{day(note.creditDate)}</Field>
                    <Field label="Against invoice">{note.invoice ? <Link to={`/invoices/${note.invoice.id}`} className="hover:underline">{note.invoice.invoiceNumber}</Link> : '—'}</Field>
                    <Field label="Customer return">{note.return ? <Link to={`/returns?record=${note.return.id}`} className="hover:underline">{note.return.returnNumber}</Link> : '—'}</Field>
                    <Field label="Taxable value">{money(note.taxableValue)}</Field>
                    <Field label="GST">{money(tax)}</Field>
                    <Field label="Total credited"><span className="font-semibold">{money(note.amount)}</span></Field>
                    <Field label="Applied to invoices">{money(Number(note.appliedAmt) - Number(note.handedBack ?? 0))}</Field>
                    {Number(note.handedBack ?? 0) > 0 ? <Field label="Handed back">{money(note.handedBack as string)}</Field> : null}
                    <DimensionsField dimensions={note.dimensions} />
                    {note.einvoice ? <Field label="E-invoice"><span className="break-all font-mono text-xs">{note.einvoice.irn ?? note.einvoice.status.toLowerCase()}</span></Field> : null}
                  </dl>
                  {note.reason ? <p className="mt-4 text-sm"><span className="text-muted-foreground">Reason:</span> {note.reason}</p> : null}
                </CardContent>
              </Card>
              {note.items?.length ? (
                <Card>
                  <CardHeader className="pb-2"><CardTitle className="text-base">Lines</CardTitle></CardHeader>
                  <CardContent className="overflow-x-auto p-0">
                    <table className="w-full text-sm">
                      <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                        <tr><th data-mobile-cell="hide" className="px-3 py-2">#</th><th data-mobile-cell="title" className="px-3 py-2">Item</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">GST %</th></tr>
                      </thead>
                      <tbody>
                        {note.items.map((it) => (
                          <tr key={it.id} className="border-b last:border-0">
                            <td className="px-3 py-2">{it.lineNo}</td>
                            <td className="px-3 py-2">{it.description}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{num(it.quantity)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{money(it.unitPrice)}</td>
                            <td className="px-3 py-2 text-right tabular-nums">{num(it.gstRate)}</td>
                          </tr>
                        ))}
                      </tbody>
                    </table>
                  </CardContent>
                </Card>
              ) : null}
            </div>
          }
        />
      ) : null}
    </AppLayout>
  );
}

export default CreditNoteDetailPage;

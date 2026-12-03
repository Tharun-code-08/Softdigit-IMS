import { useState } from 'react';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { StatusBadge } from '@/components/StatusBadge';
import { EinvoiceBadge } from '@/components/invoices/EinvoiceBadge';
import { InvoiceLinesEditor } from '@/components/invoices/InvoiceLinesEditor';
import { PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { chosenDimensions } from '@/hooks/accounting/use-dimensions';
import { DocumentDimensionFields } from '@/components/accounting/DocumentDimensionFields';
import { type CreditNote, downloadCreditNotePdf, useCreateCreditNote, useCreditNotes, useVoidCreditNote } from '@/hooks/use-credit-notes';
import { useCustomers } from '@/hooks/use-customers';
import { useInvoices } from '@/hooks/use-invoices';
import { type Product, useProducts } from '@/hooks/use-products';
import { getApiErrorMessage } from '@/lib/api-error';
import { emptyInvoiceLine, invoiceLinesProblem, type InvoiceLineDraft, toInvoiceItems } from '@/lib/invoice-lines';
import { Link } from 'react-router-dom';
import { formatRegionalDate } from '@/lib/format-money';

const selectClass = 'h-9 w-full rounded-md border border-input bg-background px-2 text-sm';
const money = (v: string | number) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

function extractProducts(raw: unknown): Product[] {
  if (!raw) return [];
  if (Array.isArray(raw)) return raw as Product[];
  const source = raw as { items?: Product[]; data?: Product[] };
  return source.items ?? source.data ?? [];
}

/** Credit notes: those from customer returns, and those made on their own for price adjustments and discounts. */
export function CreditNotesPage() {
  const { data: notes = [], isLoading } = useCreditNotes();
  const voidNote = useVoidCreditNote();

  const onVoid = (note: CreditNote) => {
    const reason = window.prompt(`Why is ${note.creditNumber} being voided?`)?.trim();
    if (!reason) return;
    voidNote.mutate(
      { id: note.id, reason },
      {
        onSuccess: () => toast.success(`${note.creditNumber} voided; its posting is reversed`),
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not void the credit note')),
      },
    );
  };

  // The e-invoice column shows once any credit note has one (a GSTIN with e-invoicing on).
  const hasEinvoices = notes.some((n) => n.einvoice);
  const columnCount = hasEinvoices ? 9 : 8;

  const onPdf = (note: CreditNote) => downloadCreditNotePdf(note.id, note.creditNumber).catch((e) => toast.error(getApiErrorMessage(e, 'Could not download the PDF')));

  return (
    <AppLayout active="Invoices">
      <div className="space-y-6">
        <PageHeader title="Credit notes" description="Credit from customer returns, and credit notes for price adjustments and discounts after the sale." />

        <NewCreditNote />

        <Card>
          <CardHeader>
            <CardTitle>Credit notes</CardTitle>
          </CardHeader>
          <CardContent className="overflow-x-auto">
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Number</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Customer</TableHead>
                  <TableHead>For</TableHead>
                  <TableHead className="text-right">Amount</TableHead>
                  <TableHead className="text-right">Applied</TableHead>
                  <TableHead>Status</TableHead>
                  {hasEinvoices ? <TableHead>E-invoice</TableHead> : null}
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {isLoading ? (
                  <TableRow>
                    <TableCell colSpan={columnCount}>Loading…</TableCell>
                  </TableRow>
                ) : notes.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={columnCount} className="py-8 text-center text-muted-foreground">No credit notes yet. Customer returns add them here, or make one above for a price adjustment.</TableCell>
                  </TableRow>
                ) : (
                  notes.map((note) => (
                    <TableRow key={note.id}>
                      <TableCell className="whitespace-nowrap"><Link to={`/credit-notes/${note.id}`} className="font-medium hover:underline">{note.creditNumber}</Link></TableCell>
                      <TableCell className="whitespace-nowrap">{formatRegionalDate(note.creditDate)}</TableCell>
                      <TableCell>{note.customer?.customerName ?? '—'}</TableCell>
                      <TableCell className="max-w-64 truncate" title={note.return ? `Return ${note.return.returnNumber}` : note.reason ?? undefined}>
                        {note.return ? `Return ${note.return.returnNumber}` : note.reason ?? '—'}
                        {note.invoice ? <span className="ml-1 text-xs text-muted-foreground">({note.invoice.invoiceNumber})</span> : null}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">{money(note.amount)}</TableCell>
                      <TableCell className="text-right tabular-nums">{money(note.appliedAmt)}</TableCell>
                      <TableCell className="whitespace-nowrap">
                        <StatusBadge status={note.status} />
                      </TableCell>
                      {hasEinvoices ? <TableCell>{note.einvoice ? <EinvoiceBadge status={note.einvoice.status} irn={note.einvoice.irn} /> : '—'}</TableCell> : null}
                      <TableCell>
                        <div className="flex justify-end gap-2">
                          <Button size="sm" variant="ghost" onClick={() => onPdf(note)}>
                            PDF
                          </Button>
                          {!note.returnId && note.status === 'ISSUED' && Number(note.appliedAmt) === 0 ? (
                            <Button size="sm" variant="outline" disabled={voidNote.isPending} onClick={() => onVoid(note)}>
                              Void
                            </Button>
                          ) : null}
                        </div>
                      </TableCell>
                    </TableRow>
                  ))
                )}
              </TableBody>
            </Table>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

function NewCreditNote() {
  const { data: customers = [] } = useCustomers();
  const { data: invoices = [] } = useInvoices();
  const create = useCreateCreditNote();
  const [customerId, setCustomerId] = useState('');
  const [invoiceId, setInvoiceId] = useState('');
  const [reason, setReason] = useState('');
  const [lines, setLines] = useState<InvoiceLineDraft[]>([emptyInvoiceLine()]);
  // Accounting dimensions (10.1b): against an invoice they start as the invoice's.
  const [dimensions, setDimensions] = useState<Record<string, string>>({});
  const chooseInvoice = (id: string) => {
    setInvoiceId(id);
    setDimensions({ ...(invoices.find((inv) => inv.id === id)?.dimensions ?? {}) });
  };
  const customerShopId = customers.find((c) => c.id === customerId)?.shopId;
  const productsQuery = useProducts({ shopId: customerShopId || undefined, isActive: true, limit: 500, page: 1 });
  const products = extractProducts(productsQuery.data);
  const customerInvoices = invoices.filter((inv) => inv.customerId === customerId && inv.status !== 'VOID' && inv.status !== 'DRAFT');
  const problem = !customerId ? 'Choose the customer' : reason.trim().length < 3 ? 'Say why the customer is credited' : invoiceLinesProblem(lines);

  const save = () =>
    create.mutate(
      {
        customerId,
        invoiceId: invoiceId || undefined,
        reason: reason.trim(),
        items: toInvoiceItems(lines),
        // Sent even when empty against an invoice, so clearing the invoice's values is kept.
        dimensions: invoiceId ? (chosenDimensions(dimensions) ?? {}) : chosenDimensions(dimensions),
      },
      {
        onSuccess: (note) => {
          toast.success(Number(note.appliedAmt) > 0 ? `${note.creditNumber} created and applied to the invoice` : `${note.creditNumber} created`);
          setInvoiceId('');
          setReason('');
          setLines([emptyInvoiceLine()]);
          setDimensions({});
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not create the credit note')),
      },
    );

  return (
    <Card>
      <CardHeader>
        <CardTitle>New credit note (no goods returned)</CardTitle>
      </CardHeader>
      <CardContent className="grid grid-cols-1 gap-4 md:grid-cols-2" data-testid="new-credit-note">
        <div className="space-y-2">
          <Label htmlFor="cn-customer">Customer</Label>
          <select
            id="cn-customer"
            className={selectClass}
            value={customerId}
            onChange={(e) => {
              setCustomerId(e.target.value);
              chooseInvoice('');
            }}
          >
            <option value="">Choose…</option>
            {customers.map((c) => (
              <option key={c.id} value={c.id}>
                {c.customerName}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2">
          <Label htmlFor="cn-invoice">Against invoice (optional)</Label>
          <select id="cn-invoice" className={selectClass} value={invoiceId} onChange={(e) => chooseInvoice(e.target.value)} disabled={!customerId}>
            <option value="">No invoice: credit stays with the customer</option>
            {customerInvoices.map((inv) => (
              <option key={inv.id} value={inv.id}>
                {inv.invoiceNumber} · {money(inv.totalValue)}
              </option>
            ))}
          </select>
        </div>
        <div className="space-y-2 md:col-span-2">
          <Label htmlFor="cn-reason">Reason</Label>
          <Input id="cn-reason" maxLength={300} placeholder="Price agreed lower, discount after sale…" value={reason} onChange={(e) => setReason(e.target.value)} />
        </div>
        <DocumentDimensionFields idPrefix="cn" className="md:col-span-2" value={dimensions} onChange={setDimensions} />
        <div className="space-y-2 md:col-span-2">
          <Label>What is credited</Label>
          <InvoiceLinesEditor lines={lines} onChange={setLines} products={products} documentNoun="credit note" totalLabel="Credit (estimate)" />
        </div>
        <div className="flex flex-wrap items-center gap-3 md:col-span-2">
          <Button onClick={save} disabled={Boolean(problem) || create.isPending}>
            {create.isPending ? 'Creating…' : 'Create credit note'}
          </Button>
          {problem ? <span className="text-sm text-muted-foreground">{problem}</span> : null}
        </div>
      </CardContent>
    </Card>
  );
}

export default CreditNotesPage;

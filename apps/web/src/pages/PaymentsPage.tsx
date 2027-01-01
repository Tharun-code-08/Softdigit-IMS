import { useRef, useState } from 'react';
import { ReceiptRateField } from '@/components/fx/ForeignCurrencyFields';
import { Link, useNavigate } from 'react-router-dom';
import { Download } from '@/components/ui/icons';
import { toast } from 'sonner';
import { PaymentEntryBanner, PaymentMethodField, paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { AppLayout } from '@/components/AppLayout';
import { DocumentReferenceSelect, PageHeader } from '@/components/shared';
import { DocumentRowActions } from '@/components/shared/DocumentRowActions';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useInvoices } from '@/hooks/use-invoices';
import { useCreatePayment, usePayments } from '@/hooks/use-payments';
import { useAuthStore } from '@/store/authStore';
import { hasAnyPermission } from '@/lib/permissions';
import { csvDate, csvMoney, exportModuleCsv } from '@/lib/module-csv';
import { formatInvoiceOption } from '@/lib/document-display';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatRegionalDate } from '@/lib/format-money';

const amount = (v: string | number | null | undefined) => Number(v ?? 0).toLocaleString('en-IN', { minimumFractionDigits: 2, maximumFractionDigits: 2 });

export function PaymentsPage({ createOnly = false }: { createOnly?: boolean }) {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  // Accountants record receipts with billing:write, without shop:write (apps plan S9).
  const canCreatePayment = hasAnyPermission(user, 'shop:write', 'billing:write');
  const { data: payments = [] } = usePayments();
  const { data: invoices = [] } = useInvoices();
  const createPayment = useCreatePayment();
  const [form, setForm] = useState({ invoiceId: '', amount: '0', method: '', reference: '', remarks: '', exchangeRate: '' });

  const selectedInvoice = invoices.find((inv) => inv.id === form.invoiceId);
  const totalValue = Number(selectedInvoice?.totalValue ?? 0);
  const paidValue = Number(selectedInvoice?.paidValue ?? 0);
  const openBalance = Math.max(totalValue - paidValue, 0);

  // One key per payment being entered: a retry after a timeout or a double
  // click replays the same payment instead of recording it twice.
  const idempotencyKeyRef = useRef<string | null>(null);

  const onCreate = async () => {
    if (!form.invoiceId || createPayment.isPending) return;
    idempotencyKeyRef.current ??=
      typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
        ? crypto.randomUUID()
        : `pay-${Date.now()}-${Math.random().toString(36).slice(2)}`;
    try {
      await createPayment.mutateAsync({
        invoiceId: form.invoiceId,
        amount: Number(form.amount),
        method: form.method || undefined,
        ...(Number(form.exchangeRate) > 0 ? { exchangeRate: Number(form.exchangeRate) } : {}),
        reference: form.reference || undefined,
        remarks: form.remarks || undefined,
        idempotencyKey: idempotencyKeyRef.current,
      });
      idempotencyKeyRef.current = null;
      setForm({ invoiceId: '', amount: '0', method: '', reference: '', remarks: '', exchangeRate: '' });
      toast.success('Payment recorded');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to record payment'));
    }
  };

  const updateForm = (patch: Partial<typeof form>) => {
    // A different payment needs a different key.
    idempotencyKeyRef.current = null;
    setForm((prev) => ({ ...prev, ...patch }));
  };

  const today = new Date();
  const aging = invoices.reduce(
    (acc, inv) => {
      const balance = Math.max(Number(inv.totalValue ?? 0) - Number(inv.paidValue ?? 0), 0);
      if (balance <= 0 || !inv.dueDate) return acc;
      const days = Math.floor((today.getTime() - new Date(inv.dueDate).getTime()) / (1000 * 60 * 60 * 24));
      if (days <= 0) acc.current += balance;
      else if (days <= 30) acc.overdue30 += balance;
      else acc.overdueMore += balance;
      return acc;
    },
    { current: 0, overdue30: 0, overdueMore: 0 },
  );

  const handleExportPayments = () => {
    const ok = exportModuleCsv('payments.csv', payments, [
      { header: 'Receipt Number', value: (payment) => payment.receiptNumber },
      { header: 'Receipt Date', value: (payment) => csvDate(payment.receiptDate) },
      { header: 'Invoice Number', value: (payment) => payment.invoice?.invoiceNumber ?? '' },
      { header: 'Amount', value: (payment) => csvMoney(payment.amount) },
      { header: 'Method', value: (payment) => payment.method ?? '' },
      { header: 'Reference', value: (payment) => payment.reference ?? '' },
      { header: 'Invoice Total', value: (payment) => csvMoney(payment.invoice?.totalValue) },
      { header: 'Invoice Paid', value: (payment) => csvMoney(payment.invoice?.paidValue) },
      { header: 'Invoice Due Date', value: (payment) => csvDate(payment.invoice?.dueDate) },
      { header: 'Remarks', value: (payment) => payment.remarks ?? '' },
      { header: 'Status', value: (payment) => (payment.reversedAt ? 'Reversed' : 'Received') },
    ]);
    if (ok) toast.success('Payments exported');
    else if (ok === false) toast.error('No payments to export');
  };

  return (
    <AppLayout active="Payments">
      <div className={createOnly ? 'create-page-shell space-y-6 p-4 max-md:space-y-4 max-md:p-0! sm:p-6' : 'space-y-6'}>
        <PageHeader title={createOnly ? 'Record payment' : 'Payments'} className={createOnly ? 'm-head-inline' : undefined} description={createOnly ? 'Create a new payment receipt' : 'Record inbound payments against issued invoices.'}>
          {createOnly ? (
            <Button variant="outline" size="sm" onClick={() => navigate('/payments')}>Back</Button>
          ) : (
            <>
              <Button variant="outline" onClick={handleExportPayments}>
                <Download className="mr-2 h-4 w-4" />
                Export CSV
              </Button>
              <Button variant="outline" className="max-md:border-primary max-md:bg-primary max-md:text-primary-foreground" onClick={() => navigate('/payments/new')} disabled={!canCreatePayment}>Add Payment</Button>
            </>
          )}
        </PageHeader>
        <PaymentEntryBanner />
        {!createOnly && <Card className="surface-1 border-white/10">
          <CardHeader className="flex flex-row items-center justify-between space-y-0">
            <CardTitle>Receivables Aging</CardTitle>
            <Link to="/aging" className="text-sm font-medium text-primary hover:underline">Full aging →</Link>
          </CardHeader>
          <CardContent className="grid gap-3 max-md:grid-cols-3 max-md:gap-2 max-md:[&_p+p]:text-[15px] max-md:[&_p+p]:[overflow-wrap:anywhere] md:grid-cols-3">
            <div className="surface-2 rounded-lg border p-3 max-md:flex max-md:flex-col max-md:justify-between max-md:p-2.5"><p className="text-xs text-muted-foreground">Current</p><p className="text-lg font-semibold tabular-nums text-foreground">{amount(aging.current)}</p></div>
            <div className="surface-2 rounded-lg border p-3 max-md:flex max-md:flex-col max-md:justify-between max-md:p-2.5"><p className="text-xs text-muted-foreground">1-30 days overdue</p><p className="text-lg font-semibold tabular-nums text-foreground">{amount(aging.overdue30)}</p></div>
            <div className="surface-2 rounded-lg border p-3 max-md:flex max-md:flex-col max-md:justify-between max-md:p-2.5"><p className="text-xs text-muted-foreground">{'>'}30 days overdue</p><p className="text-lg font-semibold tabular-nums text-foreground">{amount(aging.overdueMore)}</p></div>
          </CardContent>
        </Card>}

        {/* On phones the list page leaves this form to Add Payment, so the payments come first. */}
        <Card className={createOnly ? 'surface-1 border-white/10' : 'surface-1 border-white/10 max-md:hidden'}>
          <CardHeader><CardTitle>Record Payment</CardTitle></CardHeader>
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2">
              <Label htmlFor="payment-invoice">Invoice</Label>
              <DocumentReferenceSelect
                id="payment-invoice"
                items={invoices}
                value={form.invoiceId}
                onValueChange={(invoiceId) => updateForm({ invoiceId })}
                getValue={(invoice) => invoice.id}
                getLabel={(invoice) => formatInvoiceOption(invoice)}
                placeholder="Select invoice"
                search={{ label: 'Search invoices', placeholder: 'Search by invoice no. or customer...', empty: 'No invoices found' }}
              />
            </div>
            <div className="space-y-2"><Label htmlFor="payment-amount">Amount</Label><Input id="payment-amount" type="number" inputMode="decimal" min="0.01" max={openBalance || undefined} value={form.amount} onChange={(e) => updateForm({ amount: e.target.value })} /></div>
            <PaymentMethodField side="payments" value={form.method} onChange={(method) => setForm((p) => ({ ...p, method }))} placeholder="Bank Transfer / Cash / UPI" />
            <ReceiptRateField invoiceCurrency={selectedInvoice?.currency} invoiceRate={selectedInvoice?.fxRateUsed} rate={form.exchangeRate} onChange={(exchangeRate) => setForm((p) => ({ ...p, exchangeRate }))} />
            <div className="space-y-2"><Label htmlFor="payment-reference">Reference</Label><Input id="payment-reference" value={form.reference} onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))} /></div>
            <div className="space-y-2 md:col-span-2"><Label htmlFor="payment-remarks">Remarks</Label><Input id="payment-remarks" value={form.remarks} onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))} /></div>
            <div className="surface-2 space-y-1 rounded-md border px-3 py-2 text-sm md:col-span-2">
              <p className="tabular-nums">Total: {amount(totalValue)} | Paid: {amount(paidValue)} | Open: <span className="font-semibold">{amount(openBalance)}</span></p>
              {selectedInvoice?.dueDate ? <p className="text-xs text-muted-foreground">Due: {formatRegionalDate(selectedInvoice.dueDate)}</p> : null}
            </div>
            <div className="m-sticky-actions md:col-span-2">
              <Button onClick={onCreate} className="premium-button border-0 text-primary-foreground" disabled={!canCreatePayment || createPayment.isPending}>
                {createPayment.isPending ? 'Recording…' : 'Record Payment'}
              </Button>
            </div>
          </CardContent>
        </Card>

        {!createOnly && <Card className="surface-1 border-white/10">
          <CardHeader><CardTitle>Payments</CardTitle></CardHeader>
          <CardContent>
            <Table>
              <TableHeader><TableRow><TableHead>Receipt</TableHead><TableHead>Date</TableHead><TableHead>Invoice</TableHead><TableHead data-mobile-cell="amount" className="text-right">Amount</TableHead><TableHead>Method</TableHead><TableHead className="text-right">Actions</TableHead></TableRow></TableHeader>
              <TableBody>
                {payments.length === 0 ? <TableRow><TableCell colSpan={6} className="py-8 text-center text-muted-foreground">No payments yet. Record one above against an issued invoice.</TableCell></TableRow> : payments.map((p) => (
                  <TableRow key={p.id} onOpen={() => navigate(`/payments/${p.id}`)}>
                    <TableCell className="whitespace-nowrap"><Link to={`/payments/${p.id}`} className="font-medium hover:underline">{p.receiptNumber}</Link>{p.reversedAt ? <Badge variant="destructive" className="ml-2">Reversed</Badge> : null}</TableCell>
                    <TableCell className="whitespace-nowrap">{formatRegionalDate(p.receiptDate)}</TableCell>
                    <TableCell className="whitespace-nowrap">{p.invoice?.invoiceNumber ?? '-'}</TableCell>
                    <TableCell className="whitespace-nowrap text-right tabular-nums">{amount(p.amount)}</TableCell>
                    <TableCell className="whitespace-nowrap">{paymentMethodLabel(p.method)}</TableCell>
                    <TableCell><DocumentRowActions kind="payment" id={p.id} canSend={!p.reversedAt} /></TableCell>
                  </TableRow>
                ))}
              </TableBody>
            </Table>
          </CardContent>
        </Card>}
      </div>
    </AppLayout>
  );
}


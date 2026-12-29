import { Link, useNavigate } from 'react-router-dom';
import { useState } from 'react';
import { toast } from 'sonner';
import { PaymentEntryBanner, PaymentMethodField, paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { AppLayout } from '@/components/AppLayout';
import { PaymentRateField } from '@/components/fx/ForeignCurrencyFields';
import { DocumentReferenceSelect, PageHeader } from '@/components/shared';
import { DocumentRowActions } from '@/components/shared/DocumentRowActions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCreateSupplierPayment, useReverseSupplierPayment, useSupplierPayments } from '@/hooks/use-supplier-payments';
import { useSupplierBills } from '@/hooks/use-supplier-bills';
import { useAuthStore } from '@/store/authStore';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatBillOption } from '@/lib/document-display';
import { foreignPrefix } from '@/lib/fx-display';
import { formatRegionalDate } from '@/lib/format-money';
import { getRegionalFormat } from '@/lib/regional-format';

/** Base-currency amounts carry the currency symbol; foreign ones keep their currency code prefix. */
function formatAmount(value: string | number | null | undefined, doc?: { currency?: string | null; fxRateUsed?: string | number | null }): string {
  const amount = Number(value ?? 0);
  const prefix = doc ? foreignPrefix(doc) : '';
  const { locale, currency } = getRegionalFormat();
  if (prefix) return `${prefix}${amount.toLocaleString(locale, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}`;
  return new Intl.NumberFormat(locale, { style: 'currency', currency, minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(amount);
}

export function SupplierPaymentsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const shopId = user?.shopId ?? undefined;
  const { data: payments = [], refetch } = useSupplierPayments();
  const { data: bills = [] } = useSupplierBills({ shopId, take: 100 });
  const createPayment = useCreateSupplierPayment();
  const reversePayment = useReverseSupplierPayment();
  const [form, setForm] = useState({
    supplierBillId: '',
    amount: '0',
    method: '',
    reference: '',
    remarks: '',
    exchangeRate: '',
  });

  const selectedBill = bills.find((b) => b.id === form.supplierBillId);
  const totalValue = Number(selectedBill?.totalValue ?? 0);
  const paidValue = Number(selectedBill?.paidValue ?? 0);
  const openBalance = Math.max(totalValue - paidValue, 0);

  const onReverse = async (paymentId: string) => {
    if (!window.confirm('Reverse this payment and restore the bill balance?')) return;
    const reason = window.prompt('Reason for reversal (optional):') ?? undefined;
    try {
      await reversePayment.mutateAsync({ id: paymentId, reason: reason?.trim() || undefined });
      toast.success('Payment reversed');
      refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to reverse payment'));
    }
  };

  const onCreate = async () => {
    if (!form.supplierBillId) {
      toast.error('Select a supplier bill');
      return;
    }
    try {
      await createPayment.mutateAsync({
        supplierBillId: form.supplierBillId,
        amount: Number(form.amount),
        method: form.method || undefined,
        ...(Number(form.exchangeRate) > 0 ? { exchangeRate: Number(form.exchangeRate) } : {}),
        reference: form.reference || undefined,
        remarks: form.remarks || undefined,
        idempotencyKey:
          typeof crypto !== 'undefined' && typeof crypto.randomUUID === 'function'
            ? crypto.randomUUID()
            : `spay-${Date.now()}`,
      });
      toast.success('Supplier payment recorded');
      setForm({ supplierBillId: '', amount: '0', method: '', reference: '', remarks: '', exchangeRate: '' });
      refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to record payment'));
    }
  };

  return (
    <AppLayout active="Supplier Payments">
      <div className="space-y-6">
        <PageHeader
          title="Supplier payments"
          description="Record outbound payments against supplier bills."
        />
        <PaymentEntryBanner />

        <Card>
          <CardHeader>
            <CardTitle>Record payment</CardTitle>
          </CardHeader>
          <CardContent className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 max-md:[&>*]:min-w-0 md:grid-cols-2">
            <div className="space-y-2 max-md:col-span-2">
              <Label htmlFor="supplier-payment-bill">Supplier bill</Label>
              <DocumentReferenceSelect
                id="supplier-payment-bill"
                items={bills.filter((bill) => bill.status !== 'VOID' && bill.status !== 'PAID')}
                value={form.supplierBillId}
                onValueChange={(supplierBillId) =>
                  setForm((p) => ({ ...p, supplierBillId }))
                }
                getValue={(bill) => bill.id}
                getLabel={(bill) => formatBillOption(bill)}
                placeholder="Select supplier bill"
              />
            </div>
            <div className="space-y-2">
              <Label htmlFor="supplier-payment-amount">Amount</Label>
              <Input
                id="supplier-payment-amount"
                type="number"
                inputMode="decimal"
                min="0.01"
                max={openBalance || undefined}
                value={form.amount}
                onChange={(e) => setForm((p) => ({ ...p, amount: e.target.value }))}
              />
            </div>
            <PaymentMethodField side="supplier-payments" value={form.method} onChange={(method) => setForm((p) => ({ ...p, method }))} />
            <PaymentRateField
              billCurrency={selectedBill?.currency}
              billRate={selectedBill?.fxRateUsed}
              rate={form.exchangeRate}
              onChange={(exchangeRate) => setForm((p) => ({ ...p, exchangeRate }))}
            />
            <div className="space-y-2 max-md:col-span-2">
              <Label htmlFor="supplier-payment-reference">Reference</Label>
              <Input
                id="supplier-payment-reference"
                value={form.reference}
                onChange={(e) => setForm((p) => ({ ...p, reference: e.target.value }))}
              />
            </div>
            <div className="space-y-2 max-md:col-span-2 md:col-span-2">
              <Label htmlFor="supplier-payment-remarks">Remarks</Label>
              <Input
                id="supplier-payment-remarks"
                value={form.remarks}
                onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
              />
            </div>
            <div className="rounded-md border px-3 py-2 text-sm tabular-nums max-md:col-span-2 md:col-span-2">
              Total: {formatAmount(totalValue, selectedBill)} | Paid: {formatAmount(paidValue, selectedBill)} | Open:{' '}
              <span className="font-semibold">{formatAmount(openBalance, selectedBill)}</span>
            </div>
            <div className="max-md:col-span-2 md:col-span-2">
              <Button onClick={onCreate} disabled={createPayment.isPending} className="max-md:w-full">
                Record payment
              </Button>
            </div>
          </CardContent>
        </Card>

        <Card>
          <CardHeader>
            <CardTitle>Payments</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Payment</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Bill</TableHead>
                  <TableHead className="text-right" data-mobile-cell="amount">Amount</TableHead>
                  <TableHead>Method</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {payments.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={6} className="py-8 text-center text-muted-foreground">
                      No supplier payments yet. Record one above against an open supplier bill.
                    </TableCell>
                  </TableRow>
                ) : (
                  payments.map((payment) => (
                    <TableRow key={payment.id} onOpen={() => navigate(`/supplier-payments/${payment.id}`)}>
                      <TableCell><Link to={`/supplier-payments/${payment.id}`} className="font-medium text-primary hover:underline">{payment.paymentNumber}</Link></TableCell>
                      <TableCell className="whitespace-nowrap">
                        {formatRegionalDate(payment.paymentDate)}
                      </TableCell>
                      <TableCell>{payment.supplierBill?.billNumber ?? '-'}</TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(payment.amount, payment)}
                      </TableCell>
                      <TableCell>{paymentMethodLabel(payment.method)}</TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-2">
                          <Button
                            type="button"
                            variant="outline"
                            size="sm"
                            disabled={reversePayment.isPending}
                            onClick={() => onReverse(payment.id)}
                          >
                            Reverse
                          </Button>
                          <DocumentRowActions kind="supplier-payment" id={payment.id} />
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

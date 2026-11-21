import { Link, useParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { DocumentDetailLayout } from '@/components/documents/DocumentDetailLayout';
import { Field, day, money, num } from '@/components/documents/detail-fields';
import { DocumentDetailActions } from '@/components/shared/DocumentDetailActions';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { useSupplierPaymentDetail } from '@/hooks/use-document-detail';
import { getApiErrorMessage } from '@/lib/api-error';

/** A supplier payment's page (apps plan S11b) at /supplier-payments/:id: details, ledger and emails, with its bill. */
export function SupplierPaymentDetailPage() {
  const { id } = useParams();
  const q = useSupplierPaymentDetail(id);
  const p = q.data;
  const bill = p?.supplierBill;
  const supplier = bill?.supplier;
  const foreign = p?.currency && p.currency !== 'INR' ? p.currency : null;
  return (
    <AppLayout active="Supplier Payments">
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(q.error, 'Could not open this payment.')}</p> : null}
      {p ? (
        <DocumentDetailLayout
          title={p.paymentNumber}
          description={`Payment to ${supplier?.supplierName ?? 'a supplier'}`}
          badges={p.reversedAt ? <Badge variant="destructive">Reversed</Badge> : <Badge variant="outline">Paid</Badge>}
          actions={<DocumentDetailActions kind="supplier-payment" id={p.id} showHistory={false} canSend={!p.reversedAt} />}
          back={{ to: '/supplier-payments', label: 'Supplier payments' }}
          emails={{ kind: 'supplier-payment', id: p.id }}
          ledger={{ sourceType: 'SUPPLIER_PAYMENT', sourceId: p.id }}
          details={
            <Card>
              <CardContent className="pt-6">
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 [&>div]:min-w-0 [&_dd]:break-words">
                  <Field label="Supplier">
                    {supplier ? <Link to={`/suppliers?record=${supplier.id}&app=accounting`} className="hover:underline">{supplier.supplierName}</Link> : '—'}
                  </Field>
                  <Field label="Bill">
                    {bill ? <Link to={`/supplier-bills/${bill.id}`} className="hover:underline">{bill.billNumber}</Link> : '—'}
                  </Field>
                  <Field label="Date">{day(p.paymentDate)}</Field>
                  <Field label="Amount"><span data-testid="payment-amount" className="font-semibold">{foreign ? `${foreign} ` : ''}{money(p.amount)}</span></Field>
                  {foreign && p.fxRateUsed ? <Field label="Exchange rate">{num(p.fxRateUsed)}</Field> : null}
                  <Field label="Method">{paymentMethodLabel(p.method)}</Field>
                  <Field label="Reference">{p.reference || '—'}</Field>
                  {p.shop ? <Field label="Shop">{p.shop.shopName}</Field> : null}
                  {p.reversedAt ? <Field label="Reversed on">{day(p.reversedAt)}</Field> : null}
                </dl>
                {p.remarks ? <p className="mt-4 text-sm text-muted-foreground">{p.remarks}</p> : null}
                {p.reversalReason ? <p className="mt-2 text-sm"><span className="text-muted-foreground">Reversal reason:</span> {p.reversalReason}</p> : null}
              </CardContent>
            </Card>
          }
        />
      ) : null}
    </AppLayout>
  );
}

export default SupplierPaymentDetailPage;

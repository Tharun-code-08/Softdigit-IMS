import { paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { Link, useParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DocumentDetailLayout } from '@/components/documents/DocumentDetailLayout';
import { Field, day, money } from '@/components/documents/detail-fields';
import { DocumentDetailActions } from '@/components/shared/DocumentDetailActions';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent } from '@/components/ui/card';
import { usePaymentDetail } from '@/hooks/use-document-detail';
import { getApiErrorMessage } from '@/lib/api-error';

/** A customer receipt's page (apps plan S11b) at /payments/:id: details, ledger and emails, with its invoice. */
export function PaymentDetailPage() {
  const { id } = useParams();
  const q = usePaymentDetail(id);
  const p = q.data;
  const customer = p?.invoice?.customer;
  return (
    <AppLayout active="Payments">
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(q.error, 'Could not open this receipt.')}</p> : null}
      {p ? (
        <DocumentDetailLayout
          title={p.receiptNumber}
          description={`Receipt from ${customer?.customerName ?? 'a customer'}`}
          badges={p.reversedAt ? <Badge variant="destructive">Reversed</Badge> : <Badge variant="outline">Received</Badge>}
          actions={<DocumentDetailActions kind="payment" id={p.id} showHistory={false} canSend={!p.reversedAt} />}
          back={{ to: '/payments', label: 'Payments' }}
          emails={{ kind: 'payment', id: p.id }}
          ledger={{ sourceType: 'PAYMENT_RECEIPT', sourceId: p.id }}
          details={
            <Card>
              <CardContent className="pt-6">
                <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4">
                  <Field label="Customer">
                    {customer ? <Link to={`/customers?record=${customer.id}&app=accounting`} className="hover:underline">{customer.customerName}</Link> : '—'}
                  </Field>
                  <Field label="Invoice">
                    {p.invoice ? <Link to={`/invoices/${p.invoice.id}`} className="hover:underline">{p.invoice.invoiceNumber}</Link> : '—'}
                  </Field>
                  <Field label="Date">{day(p.receiptDate)}</Field>
                  <Field label="Amount"><span data-testid="payment-amount" className="font-semibold">{p.currency && p.currency !== 'INR' ? `${p.currency} ` : ''}{money(p.amount)}</span></Field>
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

export default PaymentDetailPage;

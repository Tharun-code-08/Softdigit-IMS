import { Link, useParams, useNavigate } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { DocumentDetailLayout } from '@/components/documents/DocumentDetailLayout';
import { Field, day, money, num } from '@/components/documents/detail-fields';
import { DimensionsField, DimensionTags } from '@/components/accounting/DocumentDimensionFields';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { DocumentDetailActions } from '@/components/shared/DocumentDetailActions';
import { Badge } from '@/components/ui/badge';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { useSupplierBillDetail, type SupplierBillDetail } from '@/hooks/use-document-detail';
import { useModuleUsable } from '@/hooks/use-module-config';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';

/** A supplier bill's page (apps plan S11b) at /supplier-bills/:id: details, ledger, payments and emails. */

/** `PARTIALLY_PAID` → `Partially paid`. */
function sentenceCase(status: string): string {
  const words = status.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

/** What the supplier is still owed: total less TDS withheld, paid and debited, never below nil. */
export function billOpenAmount(bill: Pick<SupplierBillDetail, 'totalValue' | 'paidValue' | 'debitedValue' | 'tdsAmount'>): number {
  const open = num(bill.totalValue) - num(bill.tdsAmount) - num(bill.paidValue) - num(bill.debitedValue);
  return Math.max(0, Math.round(open * 100) / 100);
}

/**
 * An import of goods (accounting 9.4): its IGST and customs duty are paid at customs, on bills of entry, which take
 * the credit (GSTR-3B 4(A)(1)). Lists them, with a link to record one from this bill. Bills of entry are a Compliance
 * page: someone who cannot use GST & TDS sees the list without the links.
 */
function BillsOfEntry({ bill }: { bill: SupplierBillDetail }) {
  const navigate = useNavigate();
  const recorded = (bill.billsOfEntry ?? []).filter((b) => b.status === 'POSTED');
  const canOpen = useModuleUsable()('compliance');
  return (
    <Card data-testid="bill-bills-of-entry">
      <CardHeader className="flex flex-row items-center justify-between gap-3 pb-2">
        <CardTitle className="text-base">Bills of entry</CardTitle>
        {canOpen && bill.status !== 'VOID' ? (
          <Link to={`/compliance/gst/bills-of-entry?bill=${bill.id}`} className="text-sm font-medium text-primary hover:underline">
            Record a bill of entry
          </Link>
        ) : null}
      </CardHeader>
      <CardContent className="space-y-2 text-sm">
        <p className="text-muted-foreground">An import of goods: the IGST and customs duty are paid at customs, on the bill of entry, and the IGST is your input tax credit.</p>
        {recorded.length ? (
          <ul className="divide-y divide-border rounded-md border border-border">
            {recorded.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center justify-between gap-2 px-3 py-2" {...rowOpenProps(canOpen && (() => navigate(`/compliance/gst/bills-of-entry?record=${b.id}`)))}>
                {canOpen ? (
                  <Link to={`/compliance/gst/bills-of-entry?record=${b.id}`} className="font-medium hover:underline">
                    {b.number} · {day(b.date)} · {b.portCode}
                  </Link>
                ) : (
                  <span className="font-medium">
                    {b.number} · {day(b.date)} · {b.portCode}
                  </span>
                )}
                <span className="tabular-nums text-muted-foreground">Duty {money(b.customsDuty)} · IGST {money(b.igst)}</span>
              </li>
            ))}
          </ul>
        ) : (
          <p className="text-muted-foreground">None recorded yet.</p>
        )}
      </CardContent>
    </Card>
  );
}

function Details({ bill }: { bill: SupplierBillDetail }) {
  const prefix = bill.currency && bill.currency !== 'INR' ? `${bill.currency} ` : '';
  const tax = num(bill.totalCgst) + num(bill.totalSgst) + num(bill.totalIgst) + num(bill.totalCess);
  return (
    <div className="space-y-4">
      <Card>
        <CardContent className="pt-6">
          <dl className="grid grid-cols-2 gap-4 sm:grid-cols-4 [&>div]:min-w-0 [&_dd]:break-words">
            <Field label="Supplier">
              {bill.purchaseOrder?.oneTimeSupplierName ? (
                // A one-time supplier's bill: the seller from the order (booked to the One Time Supplier record).
                <>
                  {bill.purchaseOrder.oneTimeSupplierName}
                  <span className="block text-xs text-muted-foreground">
                    <Link to={`/suppliers?record=${bill.supplierId}`} className="hover:underline">{bill.supplier?.supplierName ?? 'One Time Supplier'}</Link>
                    {bill.purchaseOrder.oneTimeSupplierPhone ? ` · ${bill.purchaseOrder.oneTimeSupplierPhone}` : ''}
                  </span>
                </>
              ) : bill.supplier ? (
                <Link to={`/suppliers?record=${bill.supplierId}`} className="hover:underline">{bill.supplier.supplierName}</Link>
              ) : (
                '—'
              )}
            </Field>
            <Field label="Bill date">{day(bill.billDate)}</Field>
            <Field label="Due date">{day(bill.dueDate)}</Field>
            <Field label="Supplier invoice">
              {bill.supplierInvoiceNumber ?? '—'}
              {bill.supplierInvoiceDate ? <span className="block text-xs text-muted-foreground">{day(bill.supplierInvoiceDate)}</span> : null}
            </Field>
            <Field label="Purchase order">
              {bill.purchaseOrder ? <Link to={`/purchase-orders?record=${bill.purchaseOrder.id}`} className="hover:underline">{bill.purchaseOrder.poNumber}</Link> : '—'}
            </Field>
            <Field label="Goods receipt">
              {bill.goodsReceipt ? <Link to={`/goods-receipts?record=${bill.goodsReceipt.id}`} className="hover:underline">{bill.goodsReceipt.grNumber}</Link> : '—'}
            </Field>
            <Field label="Taxable value">{prefix}{money(bill.taxableValue)}</Field>
            <Field label={bill.reverseCharge ? 'GST (reverse charge)' : 'GST'}>{prefix}{money(tax)}</Field>
            <Field label="Total">{prefix}{money(bill.totalValue)}</Field>
            {num(bill.tdsAmount) > 0 ? <Field label="TDS withheld">{money(bill.tdsAmount)}</Field> : null}
            <Field label="Paid">{money(bill.paidValue)}</Field>
            {num(bill.debitedValue) > 0 ? <Field label="Debit notes">{money(bill.debitedValue)}</Field> : null}
            <Field label="Still owed"><span data-testid="bill-open" className="font-semibold">{prefix}{money(billOpenAmount(bill))}</span></Field>
            <DimensionsField dimensions={bill.dimensions} />
          </dl>
          {bill.remarks ? <p className="mt-4 text-sm text-muted-foreground">{bill.remarks}</p> : null}
        </CardContent>
      </Card>
      {bill.isImport && !bill.reverseCharge ? <BillsOfEntry bill={bill} /> : null}
      {bill.items?.length ? (
        <Card>
          <CardHeader className="pb-2"><CardTitle className="text-base">Lines</CardTitle></CardHeader>
          <CardContent className="relative overflow-x-auto p-0">
            <table className="w-full min-w-[40rem] text-sm">
              <thead className="whitespace-nowrap border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                <tr><th className="px-3 py-2" data-mobile-cell="hide">#</th><th className="px-3 py-2" data-mobile-cell="title">Item</th><th className="px-3 py-2">Account</th><th className="px-3 py-2 text-right">Qty</th><th className="px-3 py-2 text-right">Rate</th><th className="px-3 py-2 text-right">GST %</th><th className="px-3 py-2 text-right" data-mobile-cell="amount">Taxable</th></tr>
              </thead>
              <tbody>
                {bill.items.map((it) => (
                  <tr key={it.id} className="border-b last:border-0">
                    <td className="px-3 py-2">{it.lineNo}</td>
                    <td className="px-3 py-2">
                      {it.product?.description ?? it.description ?? '—'}
                      <DimensionTags dimensions={it.dimensions} className="mt-1 flex" />
                    </td>
                    <td className="px-3 py-2">{it.account ? `${it.account.code} ${it.account.name}` : '—'}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(it.quantity)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(it.unitCost)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{num(it.gstRate)}</td>
                    <td className="px-3 py-2 text-right tabular-nums">{money(it.taxableValue)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </CardContent>
        </Card>
      ) : null}
      {/* The photo of the paper bill is kept here too. */}
      <Card className="min-w-0 p-4"><CommentsPanel kind="supplier-bills" recordId={bill.id} /></Card>
    </div>
  );
}

function Payments({ bill }: { bill: SupplierBillDetail }) {
  const navigate = useNavigate();
  return (
    <Card>
      <CardContent className="relative overflow-x-auto p-0">
        {bill.payments.length === 0 ? (
          <p className="px-6 py-4 text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <table className="w-full text-sm" data-testid="bill-payments">
            <thead className="whitespace-nowrap border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">Payment</th><th className="px-3 py-2">Date</th><th className="px-3 py-2">Method</th><th className="px-3 py-2 text-right" data-mobile-cell="amount">Amount</th></tr>
            </thead>
            <tbody>
              {bill.payments.map((p) => (
                <tr key={p.id} className="border-b last:border-0" {...rowOpenProps(() => navigate(`/supplier-payments/${p.id}`))}>
                  <td className="px-3 py-2"><Link to={`/supplier-payments/${p.id}`} className="text-primary hover:underline">{p.paymentNumber}</Link></td>
                  <td className="px-3 py-2">{day(p.paymentDate)}</td>
                  <td className="px-3 py-2">{p.method ?? '—'}</td>
                  <td className="px-3 py-2 text-right tabular-nums">{p.currency && p.currency !== 'INR' ? `${p.currency} ` : ''}{money(p.amount)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </CardContent>
    </Card>
  );
}

export function SupplierBillDetailPage() {
  const { id } = useParams();
  const q = useSupplierBillDetail(id);
  const bill = q.data;
  return (
    <AppLayout active="Supplier Bills">
      {q.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
      {q.isError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(q.error, 'Could not open this supplier bill.')}</p> : null}
      {bill ? (
        <DocumentDetailLayout
          title={bill.billNumber}
          description={`Bill from ${bill.purchaseOrder?.oneTimeSupplierName ?? bill.supplier?.supplierName ?? 'a supplier'}`}
          badges={
            <>
              <Badge variant={bill.status === 'VOID' ? 'destructive' : 'outline'}>{sentenceCase(bill.status)}</Badge>
              {bill.reverseCharge ? <Badge variant="warning">Reverse charge</Badge> : null}
              {bill.isImport ? <Badge variant="outline">{bill.reverseCharge ? 'Import of services' : 'Import'}</Badge> : null}
            </>
          }
          actions={<DocumentDetailActions kind="supplier-bill" id={bill.id} showHistory={false} canSend={bill.status !== 'VOID'} />}
          back={{ to: '/supplier-bills', label: 'Supplier bills' }}
          details={<Details bill={bill} />}
          payments={<Payments bill={bill} />}
          emails={{ kind: 'supplier-bill', id: bill.id }}
          ledger={{ sourceType: 'SUPPLIER_BILL', sourceId: bill.id }}
        />
      ) : null}
    </AppLayout>
  );
}

export default SupplierBillDetailPage;

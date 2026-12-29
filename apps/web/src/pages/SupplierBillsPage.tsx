import { useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { StatusBadge } from '@/components/StatusBadge';
import { PageHeader } from '@/components/shared';
import { DocumentRowActions } from '@/components/shared/DocumentRowActions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useSupplierBills, useVoidSupplierBill } from '@/hooks/use-supplier-bills';
import { ReceiptBillForm } from '@/components/supplier-bills/ReceiptBillForm';
import { StandaloneBillForm } from '@/components/supplier-bills/StandaloneBillForm';
import { useAuthStore } from '@/store/authStore';
import { getApiErrorMessage } from '@/lib/api-error';
import { displayDocumentNumber } from '@/lib/document-display';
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

export function SupplierBillsPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const shopId = user?.shopId ?? undefined;
  const { data: bills = [], refetch } = useSupplierBills({ shopId, take: 100 });
  const voidBill = useVoidSupplierBill();
  const [mode, setMode] = useState<'receipt' | 'standalone'>('receipt');
  const [params] = useSearchParams();
  const fromReceipt = params.get('goodsReceiptId') ?? '';

  const onVoidBill = async (billId: string) => {
    const reason = window.prompt('Reason for voiding this bill (optional):') ?? undefined;
    try {
      await voidBill.mutateAsync({ id: billId, reason: reason?.trim() || undefined });
      toast.success('Supplier bill voided');
      refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to void supplier bill'));
    }
  };

  return (
    <AppLayout active="Supplier Bills">
      <div className="space-y-6">
        <PageHeader
          title="Supplier bills"
          description="Bills from posted goods receipts, and bills for services and expenses."
        />

        <div className="flex flex-wrap gap-2 max-md:flex-nowrap max-md:[&>button]:flex-1 max-md:[&>button]:px-2" role="group" aria-label="Kind of bill">
          <Button variant={mode === 'receipt' ? 'default' : 'outline'} size="sm" aria-pressed={mode === 'receipt'} onClick={() => setMode('receipt')}>
            From a goods receipt
          </Button>
          <Button variant={mode === 'standalone' ? 'default' : 'outline'} size="sm" aria-pressed={mode === 'standalone'} onClick={() => setMode('standalone')}>
            Services and expenses
          </Button>
        </div>

        {mode === 'standalone' ? (
          <Card>
            <CardHeader>
              <CardTitle>Bill without a goods receipt</CardTitle>
            </CardHeader>
            <CardContent>
              <StandaloneBillForm defaultShopId={shopId} onCreated={() => refetch()} />
            </CardContent>
          </Card>
        ) : (
        <Card>
          <CardHeader>
            <CardTitle>Create from Goods Receipt</CardTitle>
          </CardHeader>
          <CardContent>
            <ReceiptBillForm key={fromReceipt} shopId={shopId} initialGrId={fromReceipt} onCreated={() => refetch()} />
          </CardContent>
        </Card>
        )}

        <Card>
          <CardHeader>
            <CardTitle>Supplier bills</CardTitle>
          </CardHeader>
          <CardContent>
            <Table>
              <TableHeader>
                <TableRow>
                  <TableHead>Bill</TableHead>
                  <TableHead>Date</TableHead>
                  <TableHead>Supplier</TableHead>
                  <TableHead>Supplier invoice</TableHead>
                  <TableHead>PO</TableHead>
                  <TableHead>Status</TableHead>
                  <TableHead className="text-right" data-mobile-cell="amount">Total</TableHead>
                  <TableHead className="text-right">TDS</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bills.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={10} className="py-8 text-center text-muted-foreground">
                      No supplier bills yet. Create one above from a posted goods receipt, or for services and expenses.
                    </TableCell>
                  </TableRow>
                ) : (
                  bills.map((bill) => (
                    <TableRow key={bill.id} onOpen={() => navigate(`/supplier-bills/${bill.id}`)}>
                      <TableCell><Link to={`/supplier-bills/${bill.id}`} className="font-medium text-primary hover:underline">{bill.billNumber}</Link></TableCell>
                      <TableCell className="whitespace-nowrap">{formatRegionalDate(bill.billDate)}</TableCell>
                      <TableCell>
                        {bill.purchaseOrder?.oneTimeSupplierName ? (
                          <>
                            {bill.purchaseOrder.oneTimeSupplierName}
                            <span className="ml-1.5 text-xs text-muted-foreground">one-time</span>
                          </>
                        ) : (
                          bill.supplier?.supplierName ?? '—'
                        )}
                      </TableCell>
                      <TableCell>{bill.supplierInvoiceNumber ?? '—'}</TableCell>
                      <TableCell>
                        {displayDocumentNumber(
                          bill.purchaseOrder?.poNumber ?? bill.purchaseOrderId,
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={bill.status} />
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(bill.totalValue, bill)}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {Number(bill.tdsAmount ?? 0) > 0 ? formatAmount(bill.tdsAmount, bill) : '—'}
                      </TableCell>
                      <TableCell className="text-right tabular-nums">
                        {formatAmount(bill.paidValue, bill)}
                      </TableCell>
                      <TableCell>
                        <div className="flex items-center justify-end gap-2">
                          {bill.status === 'ISSUED' && Number(bill.paidValue ?? 0) === 0 ? (
                            <Button
                              type="button"
                              variant="outline"
                              size="sm"
                              disabled={voidBill.isPending}
                              onClick={() => onVoidBill(bill.id)}
                            >
                              Void
                            </Button>
                          ) : null}
                          <DocumentRowActions kind="supplier-bill" id={bill.id} />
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

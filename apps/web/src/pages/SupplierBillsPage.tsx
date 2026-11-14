import { useState } from 'react';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { StatusBadge } from '@/components/StatusBadge';
import { DocumentReferenceSelect, PageHeader } from '@/components/shared';
import { DocumentRowActions } from '@/components/shared/DocumentRowActions';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useCreateSupplierBillFromGr, useSupplierBills, useVoidSupplierBill } from '@/hooks/use-supplier-bills';
import { useGoodsReceipt, useGoodsReceipts } from '@/hooks/use-goods-receipts';
import { StandaloneBillForm } from '@/components/supplier-bills/StandaloneBillForm';
import { useAuthStore } from '@/store/authStore';
import { getApiErrorMessage } from '@/lib/api-error';
import { displayDocumentNumber, formatGrOption } from '@/lib/document-display';

export function SupplierBillsPage() {
  const user = useAuthStore((s) => s.user);
  const shopId = user?.shopId ?? undefined;
  const { data: bills = [], refetch } = useSupplierBills({ shopId, take: 100 });
  const { data: grData } = useGoodsReceipts({ status: 'POSTED', shopId, limit: 100 });
  const createFromGr = useCreateSupplierBillFromGr();
  const voidBill = useVoidSupplierBill();
  const [mode, setMode] = useState<'receipt' | 'standalone'>('receipt');
  const [form, setForm] = useState({
    grId: '',
    dueDate: '',
    remarks: '',
    supplierInvoiceNumber: '',
    supplierInvoiceDate: '',
  });
  // The supplier's price per receipt line, where their invoice differs from the receipt.
  const [prices, setPrices] = useState<Record<string, string>>({});
  const { data: selectedGr } = useGoodsReceipt(form.grId);
  const grLines = selectedGr?.items ?? [];
  const lineCosts = grLines
    .filter((item) => prices[item.id] !== undefined && prices[item.id] !== '' && Number(prices[item.id]) !== Number(item.purchaseRate))
    .map((item) => ({ grItemId: item.id, unitCost: Number(prices[item.id]) }));
  const receiptTotal = grLines.reduce((s, item) => s + Number(item.lineValue ?? Number(item.quantity) * Number(item.purchaseRate)), 0);
  const billTotal = grLines.reduce((s, item) => s + Number(item.quantity) * Number(prices[item.id] !== undefined && prices[item.id] !== '' ? prices[item.id] : item.purchaseRate), 0);

  const postedGrs = grData?.items ?? [];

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

  const onCreate = async () => {
    if (!form.grId.trim()) {
      toast.error('Select a posted goods receipt');
      return;
    }
    try {
      await createFromGr.mutateAsync({
        grId: form.grId.trim(),
        dueDate: form.dueDate || undefined,
        remarks: form.remarks || undefined,
        supplierInvoiceNumber: form.supplierInvoiceNumber.trim() || undefined,
        supplierInvoiceDate: form.supplierInvoiceDate || undefined,
        lineCosts: lineCosts.length ? lineCosts : undefined,
      });
      toast.success('Supplier bill created');
      setForm({ grId: '', dueDate: '', remarks: '', supplierInvoiceNumber: '', supplierInvoiceDate: '' });
      setPrices({});
      refetch();
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Failed to create supplier bill'));
    }
  };

  return (
    <AppLayout active="Supplier Bills">
      <div className="space-y-6">
        <PageHeader
          title="Supplier Bills"
          description="Bills from posted goods receipts, and bills for services and expenses."
        />

        <div className="flex flex-wrap gap-2" role="group" aria-label="Kind of bill">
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
          <CardContent className="grid gap-4 md:grid-cols-2">
            <div className="space-y-2 md:col-span-2">
              <Label>Posted GR</Label>
              <DocumentReferenceSelect
                items={postedGrs}
                value={form.grId}
                onValueChange={(grId) => {
                  setForm((p) => ({ ...p, grId }));
                  setPrices({});
                }}
                getValue={(gr) => gr.id}
                getLabel={(gr) => formatGrOption(gr)}
                placeholder="Select goods receipt"
              />
            </div>
            {grLines.length ? (
              <div className="space-y-2 md:col-span-2">
                <Label>Supplier&apos;s prices (only where their invoice differs from the receipt)</Label>
                <div className="overflow-x-auto rounded-md border border-border">
                  <table className="w-full min-w-[32rem] text-sm" data-testid="gr-bill-prices">
                    <thead className="border-b border-border text-left text-xs text-muted-foreground">
                      <tr>
                        <th className="px-2 py-2 font-medium">Product</th>
                        <th className="px-2 py-2 text-right font-medium">Qty</th>
                        <th className="px-2 py-2 text-right font-medium">Receipt price</th>
                        <th className="w-36 px-2 py-2 text-right font-medium">Supplier&apos;s price</th>
                      </tr>
                    </thead>
                    <tbody>
                      {grLines.map((item) => (
                        <tr key={item.id} className="border-b border-border/60 last:border-0">
                          <td className="px-2 py-1.5">{item.product?.description ?? item.productId}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{Number(item.quantity)}</td>
                          <td className="px-2 py-1.5 text-right tabular-nums">{Number(item.purchaseRate).toFixed(2)}</td>
                          <td className="px-2 py-1">
                            <Input
                              aria-label={`Supplier price for ${item.product?.description ?? item.productId}`}
                              inputMode="decimal"
                              className="h-8 text-right"
                              placeholder={Number(item.purchaseRate).toFixed(2)}
                              value={prices[item.id] ?? ''}
                              onChange={(e) => setPrices((cur) => ({ ...cur, [item.id]: e.target.value.replace(/[^0-9.]/g, '') }))}
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
                {lineCosts.length ? (
                  <p className="text-sm" data-testid="gr-bill-variance">
                    Bill {billTotal.toFixed(2)} against the receipt&apos;s {receiptTotal.toFixed(2)}: a difference of {(billTotal - receiptTotal).toFixed(2)}, posted to purchase price variance.
                  </p>
                ) : null}
              </div>
            ) : null}
            <div className="space-y-2">
              <Label htmlFor="gr-bill-invoice">Supplier&apos;s invoice no.</Label>
              <Input id="gr-bill-invoice" maxLength={60} value={form.supplierInvoiceNumber} onChange={(e) => setForm((p) => ({ ...p, supplierInvoiceNumber: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label htmlFor="gr-bill-invoice-date">Supplier&apos;s invoice date</Label>
              <Input id="gr-bill-invoice-date" type="date" value={form.supplierInvoiceDate} onChange={(e) => setForm((p) => ({ ...p, supplierInvoiceDate: e.target.value }))} />
            </div>
            <div className="space-y-2">
              <Label>Due date</Label>
              <Input
                type="date"
                value={form.dueDate}
                onChange={(e) => setForm((p) => ({ ...p, dueDate: e.target.value }))}
              />
            </div>
            <div className="space-y-2">
              <Label>Remarks</Label>
              <Input
                value={form.remarks}
                onChange={(e) => setForm((p) => ({ ...p, remarks: e.target.value }))}
              />
            </div>
            <div className="md:col-span-2">
              <Button onClick={onCreate} disabled={createFromGr.isPending}>
                Create bill
              </Button>
            </div>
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
                  <TableHead className="text-right">Total</TableHead>
                  <TableHead className="text-right">Paid</TableHead>
                  <TableHead className="text-right">Actions</TableHead>
                </TableRow>
              </TableHeader>
              <TableBody>
                {bills.length === 0 ? (
                  <TableRow>
                    <TableCell colSpan={9}>No supplier bills found.</TableCell>
                  </TableRow>
                ) : (
                  bills.map((bill) => (
                    <TableRow key={bill.id}>
                      <TableCell>{bill.billNumber}</TableCell>
                      <TableCell>{new Date(bill.billDate).toLocaleDateString()}</TableCell>
                      <TableCell>{bill.supplier?.supplierName ?? '—'}</TableCell>
                      <TableCell>{bill.supplierInvoiceNumber ?? '—'}</TableCell>
                      <TableCell>
                        {displayDocumentNumber(
                          bill.purchaseOrder?.poNumber ?? bill.purchaseOrderId,
                        )}
                      </TableCell>
                      <TableCell>
                        <StatusBadge status={bill.status} />
                      </TableCell>
                      <TableCell className="text-right">
                        {Number(bill.totalValue ?? 0).toFixed(2)}
                      </TableCell>
                      <TableCell className="text-right">
                        {Number(bill.paidValue ?? 0).toFixed(2)}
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

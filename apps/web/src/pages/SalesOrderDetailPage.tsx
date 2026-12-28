import { useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  CheckCircle2,
  FileText,
  FileDown,
  Pencil,
  Send,
} from '@/components/ui/icons';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { LinkedDocuments } from '@/components/documents/LinkedDocuments';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useQueryClient } from '@tanstack/react-query';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { CustomFieldValuesList } from '@/components/shared/custom-fields-section';
import { useCustomFields } from '@/hooks/use-custom-fields';
import { Skeleton } from '@/components/ui/skeleton';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  useSalesOrder,
  useCancelSalesOrder,
  useCloseSalesOrder,
  useConfirmSalesOrder,
  useFulfillSalesOrder,
} from '@/hooks/use-sales-orders';
import { useCreateInvoice } from '@/hooks/use-invoices';
import { useCreateDeliveryNote } from '@/hooks/use-delivery-notes';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { useDocumentEmailHistory } from '@/hooks/use-document-email-history';
import { useSendDocumentEmail } from '@/hooks/use-document-send';
import { DocumentEmailHistoryPanel } from '@/components/shared/DocumentEmailHistoryPanel';
import { DocumentWhatsAppPanel } from '@/components/documents/DocumentWhatsAppPanel';
import { PageHeader } from '@/components/shared';
import { SerialPicker } from '@/components/serials/SerialPicker';
import { downloadDocumentPdf } from '@/lib/document-pdf';
import { cn } from '@/lib/cn';
import { getApiErrorMessage } from '@/lib/api-error';
import { isRecipientMissing, toastDocumentSent } from '@/lib/document-send-result';
import { ComposeEmailDialog } from '@/components/shared/ComposeEmailDialog';
import {
  formatOrderAmount,
  formatOrderDate,
  orderGrandTotal,
  parseOrderRemarks,
  statusLabel,
} from '@/lib/sales-order-doc';
import { csvDate, csvMoney, exportModuleCsv } from '@/lib/module-csv';

function StatusBadge({ status }: { status: string }) {
  const label = statusLabel(status);
  const styles =
    status === 'CONFIRMED'
      ? 'bg-sky-100 dark:bg-sky-500/15 text-sky-800 dark:text-sky-300'
      : status === 'FULFILLED'
        ? 'bg-muted text-foreground'
        : status === 'DRAFT'
          ? 'bg-amber-50 dark:bg-amber-500/10 text-amber-800 dark:text-amber-300'
          : 'bg-muted text-muted-foreground';

  return (
    <span
      className={cn(
        'inline-flex items-center rounded-full px-2.5 py-0.5 text-xs font-medium',
        styles,
      )}
    >
      {label}
    </span>
  );
}

function SummaryCard({ label, value }: { label: string; value: string }) {
  return (
    <Card className="m-kpi border-border/90 shadow-xs">
      <CardContent className="p-4">
        <p className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{label}</p>
        <p className="mt-1 text-base font-semibold text-foreground">{value}</p>
      </CardContent>
    </Card>
  );
}

export function SalesOrderDetailPage() {
  const { id } = useParams<{ id: string }>();
  const navigate = useNavigate();
  const orderId = id ?? '';

  const { data: order, isLoading, isError } = useSalesOrder(orderId);
  const customFields = useCustomFields('sales');
  useDocumentTitleOverride(order?.soNumber);
  const confirmOrder = useConfirmSalesOrder();
  const fulfillOrder = useFulfillSalesOrder();
  // B3.5a: ending a confirmed order releases the stock it holds.
  const cancelOrder = useCancelSalesOrder();
  const closeOrder = useCloseSalesOrder();
  const createInvoice = useCreateInvoice();
  const usable = useModuleUsable();
  const invoicesOn = usable('invoices');
  // B3.5b: with Dispatch on, goods leave on delivery notes made from the order.
  const dispatchOn = usable('dispatch');
  // B3.7b: serialised lines ship with their serials, chosen before fulfilling.
  const serialsOn = usable('serials');
  const [picking, setPicking] = useState(false);
  const [lineSerials, setLineSerials] = useState<Record<string, string[]>>({});
  const createNote = useCreateDeliveryNote();
  const queryClient = useQueryClient();
  const sendEmail = useSendDocumentEmail('sales-order');
  // Opens when the customer has no email on record: the composer sends to an address typed there.
  const [composeOpen, setComposeOpen] = useState(false);
  const emailHistoryQuery = useDocumentEmailHistory('sales-order', orderId || null);

  const remarks = parseOrderRemarks(order?.remarks);
  const grandTotal = order ? orderGrandTotal(order) : 0;
  // B3.5a: stock still held for the order (dispatch module).
  const heldUnits = (order?.stockReservations ?? []).filter((r) => r.status === 'OPEN').reduce((n, r) => n + Number(r.quantity), 0);
  const plantName = order?.shop?.shopName ?? '—';

  const onDownloadPdf = async () => {
    if (!order) return;
    try {
      await downloadDocumentPdf('sales-order', order.id);
      toast.success('PDF downloaded');
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to download PDF'));
    }
  };

  const onSendEmail = async () => {
    if (!order) return;
    try {
      const result = await sendEmail.mutateAsync({ id: order.id, resend: order.status !== 'DRAFT' });
      toastDocumentSent(result, navigate, 'Sales order emailed with PDF', 'Email queued for delivery');
    } catch (err: unknown) {
      if (isRecipientMissing(err)) setComposeOpen(true);
      else toast.error(getApiErrorMessage(err, 'Failed to send email'));
    }
  };

  const onConfirm = async () => {
    if (!order) return;
    try {
      await confirmOrder.mutateAsync(order.id);
      toast.success(`${order.soNumber} confirmed`);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to confirm order'));
    }
  };

  const onEnd = async (how: 'cancel' | 'close') => {
    if (!order) return;
    try {
      await (how === 'cancel' ? cancelOrder : closeOrder).mutateAsync(order.id);
      toast.success(how === 'cancel' ? `${order.soNumber} cancelled` : `${order.soNumber} closed short`);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, how === 'cancel' ? 'Could not cancel the order' : 'Could not close the order'));
    }
  };

  const onCreateNote = async () => {
    if (!order) return;
    try {
      const note = await createNote.mutateAsync(order.id);
      toast.success(`Delivery note ${note.dnNumber} made for what is still to ship`);
      navigate(`/delivery-notes?record=${note.id}`);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Could not make a delivery note'));
    }
  };

  const serialLines = (order?.items ?? []).filter((item) => serialsOn && item.product?.isSerialised && Number(item.quantity) - Number(item.shippedQty ?? 0) > 0);
  const onFulfill = async () => {
    if (!order) return;
    if (serialLines.length && !picking) {
      setPicking(true);
      return;
    }
    try {
      await fulfillOrder.mutateAsync(serialLines.length ? { id: order.id, lines: serialLines.map((item) => ({ itemId: item.id!, serialNumbers: lineSerials[item.id!] ?? [] })) } : order.id);
      setPicking(false);
      toast.success(`${order.soNumber} fulfilled`);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to fulfill order'));
    }
  };

  const onCreateInvoice = async () => {
    if (!order) return;
    try {
      const invoice = await createInvoice.mutateAsync({
        salesOrderId: order.id,
        shopId: order.shopId,
        customerId: order.customerId,
        totalValue: grandTotal,
        remarks: `Invoice for ${order.soNumber}`,
      });
      void queryClient.invalidateQueries({ queryKey: ['sales-orders', 'detail', order.id] });
      // Apps plan S14: straight to the new invoice.
      toast.success(invoice?.invoiceNumber ? `Invoice ${invoice.invoiceNumber} created` : 'Invoice created', invoice?.id ? { action: { label: 'Open', onClick: () => navigate(`/invoices/${invoice.id}`) } } : undefined);
    } catch (err: unknown) {
      toast.error(getApiErrorMessage(err, 'Failed to create invoice'));
    }
  };

  const onExportCsv = () => {
    if (!order) return;
    const ok = exportModuleCsv(
      `${order.soNumber}.csv`,
      (order.items ?? []).map((item) => ({ order, item })),
      [
        { header: 'SO Number', value: ({ order: current }) => current.soNumber },
        { header: 'Order Date', value: ({ order: current }) => csvDate(current.orderDate) },
        { header: 'Expected Date', value: ({ order: current }) => csvDate(current.expectedDate) },
        { header: 'Customer', value: ({ order: current }) => current.customer?.customerName ?? '' },
        { header: 'Plant', value: ({ order: current }) => current.shop?.shopName ?? '' },
        { header: 'Status', value: ({ order: current }) => statusLabel(current.status) },
        { header: 'Quotation', value: ({ order: current }) => current.salesQuotation?.quoteNumber ?? '' },
        { header: 'Product Code', value: ({ item }) => item.product?.productCode ?? '' },
        { header: 'Description', value: ({ item }) => item.description ?? item.product?.description ?? '' },
        { header: 'Quantity', value: ({ item }) => item.quantity },
        { header: 'UOM', value: ({ item }) => item.uom },
        { header: 'Unit Price', value: ({ item }) => csvMoney(item.unitPrice) },
        { header: 'Line Value', value: ({ item }) => csvMoney(item.lineValue) },
        { header: 'Remarks', value: ({ order: current }) => current.remarks ?? '' },
      ],
    );
    if (ok) toast.success('Sales order exported');
    else if (ok === false) toast.error('No sales order lines to export');
  };

  if (isLoading) {
    return (
      <AppLayout active="Sales">
        <div className="space-y-4">
          <Skeleton className="h-8 w-48" />
          <div className="grid gap-3 sm:grid-cols-4">
            {Array.from({ length: 4 }).map((_, i) => (
              <Skeleton key={i} className="h-20 rounded-xl" />
            ))}
          </div>
          <Skeleton className="h-64 rounded-xl" />
        </div>
      </AppLayout>
    );
  }

  if (isError || !order) {
    return (
      <AppLayout active="Sales">
        <div className="rounded-xl border border-red-200 dark:border-red-500/30 bg-red-50 dark:bg-red-500/10 p-6 text-center">
          <p className="font-medium text-red-800 dark:text-red-300">Sales order not found</p>
          <Button variant="outline" className="mt-4" asChild>
            <Link to="/sales">Back to Sales Orders</Link>
          </Button>
        </div>
      </AppLayout>
    );
  }

  const notesDisplay =
    remarks.notes ||
    (order.salesQuotation ? `Converted from Quotation ${order.salesQuotation.quoteNumber}` : '');

  return (
    <AppLayout active="Sales">
      <div className="space-y-6">
        <PageHeader title={order.soNumber}>
          <Button variant="ghost" size="sm" className="max-md:-order-2 max-md:-ml-3 max-md:flex-none!" onClick={() => navigate('/sales')}>
            <ArrowLeft className="mr-2 h-4 w-4" />
            Back to Sales Orders
          </Button>
          <span className="contents max-md:-order-2 max-md:ml-auto max-md:block"><StatusBadge status={order.status} /></span>
          <Button variant="outline" onClick={onExportCsv}>
            <FileDown className="mr-2 h-4 w-4" />
            Export CSV
          </Button>
          <Button variant="outline" onClick={onDownloadPdf}>
            <FileDown className="mr-2 h-4 w-4" />
            Download PDF
          </Button>
          {order.status !== 'DRAFT' && (
            <Button variant="outline" onClick={onSendEmail} disabled={sendEmail.isPending}>
              <Send className="mr-2 h-4 w-4" />
              {sendEmail.isPending ? 'Sending…' : 'Email customer'}
            </Button>
          )}
          {order.status !== 'DRAFT' && composeOpen ? (
            <ComposeEmailDialog kind="sales-order" id={order.id} open={composeOpen} onOpenChange={setComposeOpen} resend />
          ) : null}
          {/* B3.5c: an order delivered on delivery notes is invoiced note by note. */}
          {(order.deliveryNotes ?? []).some((n) => n.status === 'POSTED') ? null : (
            <Button variant="outline" onClick={onCreateInvoice} disabled={createInvoice.isPending}>
              <FileText className="mr-2 h-4 w-4" />
              Generate Invoice
            </Button>
          )}
          {order.status === 'DRAFT' && (
            <>
              <Button
                variant="outline"
                onClick={() => navigate('/sales', { state: { editOrderId: order.id } })}
              >
                <Pencil className="mr-2 h-4 w-4" />
                Edit
              </Button>
              <Button
                className="max-md:-order-1 max-md:basis-full"
                disabled={confirmOrder.isPending}
                onClick={onConfirm}
              >
                <CheckCircle2 className="mr-2 h-4 w-4" />
                Confirm Order
              </Button>
            </>
          )}
          {order.status === 'CONFIRMED' && dispatchOn ? (
            <Button className="max-md:-order-1 max-md:basis-full" disabled={createNote.isPending} onClick={() => void onCreateNote()}>
              Create delivery note
            </Button>
          ) : null}
          {order.status === 'CONFIRMED' && !dispatchOn && (
            <Button
              className="max-md:-order-1 max-md:basis-full"
              disabled={fulfillOrder.isPending}
              onClick={onFulfill}
            >
              {picking ? 'Fulfill with these serials' : 'Fulfill Order'}
            </Button>
          )}
          {order.status === 'CONFIRMED' ? (
            (order.items ?? []).some((item) => Number(item.shippedQty ?? 0) > 0) ? (
              <Button variant="outline" disabled={closeOrder.isPending} onClick={() => void onEnd('close')} title="What hasn't shipped won't; the stock it holds is released">
                Close short
              </Button>
            ) : (
              <Button variant="outline" disabled={cancelOrder.isPending} onClick={() => void onEnd('cancel')} title="Cancels the order; the stock it holds is released">
                Cancel order
              </Button>
            )
          ) : null}
        </PageHeader>

        {picking && serialLines.length ? (
          <Card data-testid="fulfil-serials">
            <CardContent className="space-y-3 p-4 text-sm">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <p className="font-medium">Choose the serial numbers that leave with this order</p>
                <Button variant="ghost" size="sm" onClick={() => setPicking(false)}>
                  Cancel
                </Button>
              </div>
              {serialLines.map((item) => {
                const left = Number(item.quantity) - Number(item.shippedQty ?? 0);
                return (
                  <div key={item.id} className="grid gap-2 sm:grid-cols-[14rem_1fr]">
                    <p>
                      <span className="font-mono text-xs">{item.product?.productCode}</span> {item.description ?? item.product?.description}
                      <span className="block text-xs text-muted-foreground">{left} to ship</span>
                    </p>
                    <SerialPicker
                      productId={item.productId}
                      shopId={order.shopId}
                      quantity={left}
                      value={lineSerials[item.id!] ?? []}
                      onChange={(v) => setLineSerials({ ...lineSerials, [item.id!]: v })}
                      label={`Serials of ${item.product?.productCode ?? 'line'}`}
                    />
                  </div>
                );
              })}
            </CardContent>
          </Card>
        ) : null}

        {dispatchOn && order.deliveryNotes?.length ? (
          <LinkedDocuments
            title="Delivery notes"
            documents={order.deliveryNotes.map((n) => ({ id: n.id, number: n.dnNumber, to: `/delivery-notes?record=${n.id}`, date: n.dnDate, status: n.status === 'POSTED' ? 'delivered' : n.status.toLowerCase() }))}
          />
        ) : null}

        {invoicesOn ? (
          <LinkedDocuments
            title="Invoices"
            documents={(order.invoices ?? []).map((i) => ({ id: i.id, number: i.invoiceNumber, to: `/invoices/${i.id}`, date: i.invoiceDate, status: i.kind === 'DEBIT_NOTE' ? `debit note · ${i.status}` : i.status, amount: i.totalValue }))}
          />
        ) : null}

        <div className="m-kpi-grid grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <SummaryCard label="Customer" value={order.customer?.customerName ?? '—'} />
          <SummaryCard label="Total Amount" value={formatOrderAmount(grandTotal)} />
          <SummaryCard label="Payment Terms" value={remarks.paymentTerms} />
          <SummaryCard
            label="Delivery Date"
            value={order.expectedDate ? formatOrderDate(order.expectedDate) : '—'}
          />
        </div>
        {heldUnits > 0 ? (
          <p className="text-sm text-muted-foreground" data-testid="so-reserved">
            {heldUnits} unit{heldUnits === 1 ? '' : 's'} of stock reserved for this order until it ships, or is cancelled or closed.
          </p>
        ) : null}

        {order.status !== 'DRAFT' && <DocumentWhatsAppPanel kind="sales-order" id={order.id} />}

        {order.status !== 'DRAFT' && (
          <DocumentEmailHistoryPanel
            summary={emailHistoryQuery.data?.summary}
            history={emailHistoryQuery.data?.history}
            isLoading={emailHistoryQuery.isLoading}
          />
        )}

        <Card className="border-border/90 shadow-xs">
          <CardHeader className="pb-2">
            <CardTitle className="text-base">Line Items</CardTitle>
          </CardHeader>
          <CardContent className="p-0 pt-0">
            <div className="overflow-x-auto">
              <Table>
                <TableHeader>
                  <TableRow className="bg-muted/80 hover:bg-muted/80">
                    <TableHead className="text-xs font-semibold uppercase tracking-wide">
                      Product
                    </TableHead>
                    <TableHead className="text-xs font-semibold uppercase tracking-wide">
                      Plant
                    </TableHead>
                    <TableHead className="text-xs font-semibold uppercase tracking-wide">
                      Storage Loc.
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold uppercase tracking-wide">
                      Qty Ordered
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold uppercase tracking-wide">
                      Qty Issued
                    </TableHead>
                    <TableHead className="text-right text-xs font-semibold uppercase tracking-wide">
                      Unit Price
                    </TableHead>
                    <TableHead data-mobile-cell="amount" className="text-right text-xs font-semibold uppercase tracking-wide">
                      Total
                    </TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {(order.items ?? []).length === 0 ? (
                    <TableRow>
                      <TableCell colSpan={7} className="py-10 text-center text-muted-foreground">
                        No line items
                      </TableCell>
                    </TableRow>
                  ) : (
                    (order.items ?? []).map((line) => (
                      <TableRow key={line.id}>
                        <TableCell className="min-w-40">
                          <p className="font-medium text-foreground">
                            {line.description ?? line.product?.description ?? '—'}
                          </p>
                          <p className="text-xs text-muted-foreground">
                            {line.product?.productCode ?? '—'}
                          </p>
                        </TableCell>
                        <TableCell className="text-muted-foreground">{plantName}</TableCell>
                        <TableCell className="text-muted-foreground">—</TableCell>
                        <TableCell className="text-right tabular-nums">
                          {line.entryUom ? (
                            <>
                              {Number(line.entryQuantity)} {line.entryUom}
                              <span className="block text-[11px] text-muted-foreground">= {Number(line.quantity)} {line.uom}</span>
                            </>
                          ) : (
                            Number(line.quantity)
                          )}
                        </TableCell>
                        <TableCell className="text-right tabular-nums">
                          {Number(line.shippedQty ?? 0)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right tabular-nums">
                          {formatOrderAmount(line.entryUom ? Number(line.entryRate) : line.unitPrice)}
                        </TableCell>
                        <TableCell className="whitespace-nowrap text-right font-medium tabular-nums text-foreground">
                          {formatOrderAmount(line.lineValue)}
                        </TableCell>
                      </TableRow>
                    ))
                  )}
                </TableBody>
              </Table>
            </div>
            <div className="flex justify-end border-t border-border px-4 py-3">
              <div className="text-right">
                <span className="mr-4 text-sm font-semibold text-foreground">Grand Total</span>
                <span className="text-lg font-semibold text-primary">
                  {formatOrderAmount(grandTotal)}
                </span>
              </div>
            </div>
          </CardContent>
        </Card>

        <CustomFieldValuesList fields={customFields} values={order.customFields} />

        {notesDisplay ? (
          <Card className="border-border/90 shadow-xs">
            <CardHeader className="pb-2">
              <CardTitle className="text-base">{remarks.notes ? 'Note on printed document' : 'Notes'}</CardTitle>
            </CardHeader>
            <CardContent>
              <p className="whitespace-pre-wrap text-sm text-foreground">{notesDisplay}</p>
            </CardContent>
          </Card>
        ) : null}

        <CommentsPanel kind="sales-orders" recordId={order.id} />
      </div>
    </AppLayout>
  );
}

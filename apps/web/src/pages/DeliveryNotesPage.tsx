import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DELIVERY_NOTE_STATUS_LABEL,
  useCancelDeliveryNote,
  useDeliveryNote,
  useDeliveryNotes,
  usePostDeliveryNote,
  useUpdateDeliveryNote,
  type DeliveryNote,
  type DeliveryNoteStatus,
} from '@/hooks/use-delivery-notes';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCreateInvoice } from '@/hooks/use-invoices';
import { useModuleUsable } from '@/hooks/use-module-config';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const fieldClass = 'h-9 rounded-md border border-input bg-background px-2 text-sm';
const day = (v: string) => new Date(v).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const TONE: Record<DeliveryNoteStatus, string> = {
  DRAFT: 'bg-muted text-muted-foreground',
  POSTED: 'bg-emerald-100 text-emerald-800 dark:bg-emerald-500/15 dark:text-emerald-300',
  CANCELLED: 'bg-muted text-muted-foreground line-through',
};
const Pill = ({ status }: { status: DeliveryNoteStatus }) => <span className={`rounded px-2 py-0.5 text-xs font-medium ${TONE[status]}`}>{DELIVERY_NOTE_STATUS_LABEL[status]}</span>;

/** One note: its lines (a draft's quantities can be lowered for a partial delivery), then deliver or cancel it. */
function NoteDetail({ id, canEdit, onClose }: { id: string; canEdit: boolean; onClose: () => void }) {
  const note = useDeliveryNote(id).data;
  const update = useUpdateDeliveryNote();
  const post = usePostDeliveryNote();
  const cancel = useCancelDeliveryNote();
  // B3.5c: a delivered note is invoiced (once).
  const createInvoice = useCreateInvoice();
  const navigate = useNavigate();
  const invoicesOn = useModuleUsable()('invoices');
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  useEffect(() => {
    if (note) setQuantities(Object.fromEntries((note.items ?? []).map((l) => [l.salesOrderItemId, String(Number(l.quantity))])));
  }, [note]);
  if (!note) return <p className="text-sm text-muted-foreground">Loading the delivery note…</p>;
  const draft = note.status === 'DRAFT';
  const changed = (note.items ?? []).some((l) => Number(quantities[l.salesOrderItemId]) !== Number(l.quantity));
  const deliver = async () => {
    try {
      if (changed) {
        await update.mutateAsync({ id: note.id, items: (note.items ?? []).filter((l) => Number(quantities[l.salesOrderItemId]) > 0).map((l) => ({ salesOrderItemId: l.salesOrderItemId, quantity: Number(quantities[l.salesOrderItemId]) })) });
      }
      await post.mutateAsync(note.id);
      toast.success(`${note.dnNumber} delivered`);
    } catch (e) {
      toast.error(getApiErrorMessage(e, 'Could not deliver it'));
    }
  };

  return (
    <Card data-testid="delivery-note-detail">
      <CardHeader className="flex flex-row flex-wrap items-center justify-between gap-2">
        <CardTitle className="flex items-center gap-2">
          {note.dnNumber} <Pill status={note.status} />
        </CardTitle>
        <Button variant="ghost" size="sm" onClick={onClose}>
          Back to the list
        </Button>
      </CardHeader>
      <CardContent className="space-y-4 text-sm">
        <p className="text-muted-foreground">
          {note.customer.customerName} · {note.shop.shopName} · {day(note.dnDate)} · order{' '}
          <Link className="text-primary underline" to={`/sales/${note.salesOrderId}`}>
            {note.salesOrder.soNumber}
          </Link>
        </p>
        <table className="w-full text-sm" data-testid="delivery-note-lines">
          <thead className="text-left text-xs text-muted-foreground">
            <tr>
              <th className="py-1 font-medium">Product</th>
              <th className="py-1 text-right font-medium">Ordered</th>
              <th className="py-1 text-right font-medium">Shipped before</th>
              <th className="py-1 text-right font-medium">On this note</th>
            </tr>
          </thead>
          <tbody>
            {(note.items ?? []).map((l) => (
              <tr key={l.id} className="border-t">
                <td className="py-1.5">
                  <span className="font-mono text-xs">{l.product?.productCode}</span> {l.product?.description}
                </td>
                <td className="py-1.5 text-right tabular-nums">{Number(l.salesOrderItem?.quantity ?? 0)}</td>
                <td className="py-1.5 text-right tabular-nums">{draft ? Number(l.salesOrderItem?.shippedQty ?? 0) : '—'}</td>
                <td className="py-1.5 text-right">
                  {draft && canEdit ? (
                    <Input
                      aria-label={`Quantity of ${l.product?.productCode ?? 'line'}`}
                      type="number"
                      inputMode="decimal"
                      min="0"
                      className="ml-auto h-8 w-24 text-right tabular-nums"
                      value={quantities[l.salesOrderItemId] ?? ''}
                      onChange={(e) => setQuantities({ ...quantities, [l.salesOrderItemId]: e.target.value })}
                    />
                  ) : (
                    <span className="tabular-nums">
                      {Number(l.quantity)} {l.uom}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
        {draft ? <p className="text-muted-foreground">Delivering issues these quantities from stock against the order; lower a quantity to deliver part of a line.</p> : null}
        {(note.invoices ?? []).length ? (
          <p data-testid="delivery-note-invoices">
            Invoiced:{' '}
            {(note.invoices ?? []).map((inv, i) => (
              <span key={inv.id}>
                {i ? ', ' : ''}
                <Link className="text-primary underline" to={`/invoices/${inv.id}`}>
                  {inv.invoiceNumber}
                </Link>
                {inv.status === 'VOID' ? ' (void)' : ''}
              </span>
            ))}
          </p>
        ) : null}
        {canEdit && invoicesOn && note.status === 'POSTED' && !(note.invoices ?? []).some((inv) => inv.status !== 'VOID') ? (
          <div className="border-t pt-3">
            <Button
              disabled={createInvoice.isPending}
              onClick={() =>
                createInvoice.mutate(
                  { shopId: note.shopId, customerId: note.customer.id, deliveryNoteId: note.id },
                  {
                    onSuccess: (invoice) => {
                      toast.success(`Invoice ${invoice.invoiceNumber} made for ${note.dnNumber}`);
                      navigate(`/invoices/${invoice.id}`);
                    },
                    onError: (e) => toast.error(getApiErrorMessage(e, 'Could not invoice it')),
                  },
                )
              }
            >
              Create invoice
            </Button>
          </div>
        ) : null}
        {canEdit && draft ? (
          <div className="flex flex-wrap gap-2 border-t pt-3">
            <Button disabled={post.isPending || update.isPending} onClick={() => void deliver()}>
              Deliver
            </Button>
            <Button
              variant="ghost"
              className="text-destructive"
              disabled={cancel.isPending}
              onClick={() => cancel.mutate(note.id, { onSuccess: () => toast.success(`${note.dnNumber} cancelled`), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not cancel it')) })}
            >
              Cancel note
            </Button>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}

/** B3.5b: delivery notes: goods delivered against confirmed sales orders (dispatch module). */
export function DeliveryNotesPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'shop:write');
  const [params, setParams] = useSearchParams();
  const record = params.get('record');
  const [status, setStatus] = useState('');
  const list = useDeliveryNotes({ status });
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('record', id);
    else next.delete('record');
    setParams(next);
  };

  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Delivery notes" description="Goods delivered against confirmed sales orders. Make one from an order; delivering it issues the stock." />
        {record ? (
          <NoteDetail id={record} canEdit={canEdit} onClose={() => open(null)} />
        ) : (
          <Card>
            <CardContent className="space-y-3 pt-6">
              <div className="flex items-center gap-2">
                <Label htmlFor="dn-status">Status</Label>
                <select id="dn-status" className={`${fieldClass} w-48`} value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">All</option>
                  {(Object.keys(DELIVERY_NOTE_STATUS_LABEL) as DeliveryNoteStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {DELIVERY_NOTE_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="delivery-note-list">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="py-2 font-medium">Note</th>
                      <th className="py-2 font-medium">Order</th>
                      <th className="py-2 font-medium">Customer</th>
                      <th className="py-2 font-medium">Date</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(list.data ?? []).map((n: DeliveryNote) => (
                      <tr key={n.id} className="border-t">
                        <td className="py-2">
                          <button type="button" className="font-mono text-primary underline" onClick={() => open(n.id)}>
                            {n.dnNumber}
                          </button>
                        </td>
                        <td className="py-2 font-mono text-xs">{n.salesOrder.soNumber}</td>
                        <td className="py-2">{n.customer.customerName}</td>
                        <td className="py-2">{day(n.dnDate)}</td>
                        <td className="py-2">
                          <Pill status={n.status} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
                {!list.isLoading && !list.data?.length ? <p className="py-8 text-center text-sm text-muted-foreground">No delivery notes{status ? ' with this status' : ''}. Make one from a confirmed sales order.</p> : null}
              </div>
            </CardContent>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}

export default DeliveryNotesPage;

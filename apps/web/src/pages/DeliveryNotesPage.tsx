import { useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { SerialPicker } from '@/components/serials/SerialPicker';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  DELIVERY_NOTE_STATUS_LABEL,
  useCancelDeliveryNote,
  useDeliveryNote,
  useDeliveryNotes,
  useMakeDeliveryEwayBill,
  usePostDeliveryNote,
  useReservationExpiry,
  useSetReservationExpiry,
  useUpdateDeliveryNote,
  type DeliveryNote,
  type DeliveryNoteStatus,
} from '@/hooks/use-delivery-notes';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';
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
  const usable = useModuleUsable();
  const invoicesOn = usable('invoices');
  // B3.5d: a delivery challan e-way bill, and a pick list.
  const ewayOn = usable('eway-bills');
  const makeEway = useMakeDeliveryEwayBill();
  const [quantities, setQuantities] = useState<Record<string, string>>({});
  // B3.7b: a serialised product's serials, with the serials module on.
  const serialsOn = usable('serials');
  const [serials, setSerials] = useState<Record<string, string[]>>({});
  useEffect(() => {
    if (note) {
      setQuantities(Object.fromEntries((note.items ?? []).map((l) => [l.salesOrderItemId, String(Number(l.quantity))])));
      setSerials(Object.fromEntries((note.items ?? []).map((l) => [l.salesOrderItemId, l.serialNumbers ?? []])));
    }
  }, [note]);
  if (!note) return <p className="text-sm text-muted-foreground">Loading the delivery note…</p>;
  const draft = note.status === 'DRAFT';
  const serialised = (l: { product?: { isSerialised?: boolean } }) => serialsOn && Boolean(l.product?.isSerialised);
  const changed = (note.items ?? []).some(
    (l) => Number(quantities[l.salesOrderItemId]) !== Number(l.quantity) || (serialised(l) && (serials[l.salesOrderItemId] ?? []).join('\n') !== (l.serialNumbers ?? []).join('\n')),
  );
  const deliver = async () => {
    try {
      if (changed) {
        await update.mutateAsync({ id: note.id, items: (note.items ?? []).filter((l) => Number(quantities[l.salesOrderItemId]) > 0).map((l) => ({ salesOrderItemId: l.salesOrderItemId, quantity: Number(quantities[l.salesOrderItemId]), ...(serialised(l) ? { serialNumbers: serials[l.salesOrderItemId] ?? [] } : {}) })) });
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
              <th data-mobile-cell="wide" className="py-1 text-right font-medium">On this note</th>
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
                  {serialised(l) && draft && canEdit ? (
                    <SerialPicker
                      className="ml-auto mt-1 max-w-xs text-left"
                      productId={l.productId}
                      shopId={note.shopId}
                      quantity={Number(quantities[l.salesOrderItemId] ?? 0)}
                      value={serials[l.salesOrderItemId] ?? []}
                      onChange={(v) => setSerials({ ...serials, [l.salesOrderItemId]: v })}
                      label={`Serials of ${l.product?.productCode ?? 'line'}`}
                    />
                  ) : (l.serialNumbers ?? []).length ? (
                    <p className="mt-0.5 font-mono text-[11px] text-muted-foreground" data-testid="delivery-note-serials">
                      {(l.serialNumbers ?? []).join(', ')}
                    </p>
                  ) : null}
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
        {(note.ewayBills ?? []).length ? (
          <p data-testid="delivery-note-eway">
            E-way bill:{' '}
            {(note.ewayBills ?? []).map((b) => `${b.ewayBillNumber}${b.status === 'CANCELLED' ? ' (cancelled)' : ''}`).join(', ')}{' '}
            <Link className="text-primary underline" to="/eway-bills">
              E-way bills
            </Link>
          </p>
        ) : null}
        {note.status !== 'CANCELLED' ? (
          <div className="flex flex-wrap gap-2">
            <Button variant="outline" size="sm" asChild>
              <Link to={`/delivery-notes/pick-list?ids=${note.id}`}>Pick list</Link>
            </Button>
            {canEdit && ewayOn && !(note.ewayBills ?? []).some((b) => b.status !== 'CANCELLED') ? (
              <Button
                variant="outline"
                size="sm"
                disabled={makeEway.isPending}
                onClick={() =>
                  makeEway.mutate(note.id, {
                    onSuccess: () => {
                      toast.success(`E-way bill draft made for ${note.dnNumber}`);
                      navigate('/eway-bills');
                    },
                    onError: (e) => toast.error(getApiErrorMessage(e, 'Could not make the e-way bill')),
                  })
                }
              >
                Make e-way bill
              </Button>
            ) : null}
          </div>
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
          <div className="flex flex-wrap gap-2 border-t pt-3 max-md:[&>button]:flex-1">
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
        <CommentsPanel kind="delivery-notes" recordId={note.id} />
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
  const navigate = useNavigate();
  // B3.5d: notes picked together, and how long reservations last.
  const [picked, setPicked] = useState<string[]>([]);
  const canSet = hasPermission(user, 'company:write');
  const expiry = useReservationExpiry(canSet);
  const setExpiry = useSetReservationExpiry();
  const [days, setDays] = useState('');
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
              <div className="flex flex-wrap items-center gap-2 max-md:flex-nowrap">
                <Label htmlFor="dn-status">Status</Label>
                <select id="dn-status" className={`${fieldClass} w-48 max-md:min-w-0 max-md:flex-1`} value={status} onChange={(e) => setStatus(e.target.value)}>
                  <option value="">All</option>
                  {(Object.keys(DELIVERY_NOTE_STATUS_LABEL) as DeliveryNoteStatus[]).map((s) => (
                    <option key={s} value={s}>
                      {DELIVERY_NOTE_STATUS_LABEL[s]}
                    </option>
                  ))}
                </select>
                <Button variant="outline" size="sm" className="ml-auto" disabled={!picked.length} onClick={() => navigate(`/delivery-notes/pick-list?ids=${picked.join(',')}`)}>
                  Pick list{picked.length ? ` (${picked.length})` : ''}
                </Button>
              </div>
              <div className="overflow-x-auto">
                <table className="w-full text-sm" data-testid="delivery-note-list">
                  <thead className="text-left text-xs text-muted-foreground">
                    <tr>
                      <th className="w-8 py-2 font-medium">
                        <span className="sr-only">Pick</span>
                      </th>
                      <th className="py-2 font-medium">Note</th>
                      <th className="py-2 font-medium">Order</th>
                      <th className="py-2 font-medium">Customer</th>
                      <th className="py-2 font-medium">Date</th>
                      <th className="py-2 font-medium">Status</th>
                    </tr>
                  </thead>
                  <tbody>
                    {(list.data ?? []).map((n: DeliveryNote) => (
                      <tr key={n.id} className="border-t" {...rowOpenProps(() => open(n.id))}>
                        <td className="py-2">
                          {n.status !== 'CANCELLED' ? (
                            <input
                              type="checkbox"
                              aria-label={`Pick ${n.dnNumber}`}
                              className="h-4 w-4 accent-primary"
                              checked={picked.includes(n.id)}
                              onChange={() => setPicked((p) => (p.includes(n.id) ? p.filter((x) => x !== n.id) : [...p, n.id]))}
                            />
                          ) : null}
                        </td>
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
              {canSet ? (
                <div className="flex flex-wrap items-end gap-2 border-t pt-3" data-testid="reservation-expiry">
                  <div className="space-y-1 max-md:w-full">
                    <Label htmlFor="dn-expiry">Release stock reserved for orders after (days)</Label>
                    <Input id="dn-expiry" type="number" min="0" className="w-32 max-md:w-full" placeholder={String(expiry.data ?? 0)} value={days} onChange={(e) => setDays(e.target.value)} />
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={days === '' || setExpiry.isPending}
                    onClick={() =>
                      setExpiry.mutate(Math.max(0, Math.floor(Number(days) || 0)), {
                        onSuccess: () => {
                          toast.success(Number(days) > 0 ? `Reservations now last ${Math.floor(Number(days))} days` : 'Reservations no longer expire');
                          setDays('');
                        },
                        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save it')),
                      })
                    }
                  >
                    Save
                  </Button>
                  <p className="text-xs text-muted-foreground">{expiry.data ? `Now: ${expiry.data} days, checked nightly.` : 'Now: never (0).'}</p>
                </div>
              ) : null}
            </CardContent>
          </Card>
        )}
      </div>
    </AppLayout>
  );
}

export default DeliveryNotesPage;

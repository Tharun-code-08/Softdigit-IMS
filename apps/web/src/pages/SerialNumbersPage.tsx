import { useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { SERIAL_EVENT_LABEL, SERIAL_STATUS_LABEL, type SerialStatus, useSerialNumber, useSerialNumbers, useUpdateSerialNumber } from '@/hooks/use-serial-numbers';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';

const STATUSES = Object.keys(SERIAL_STATUS_LABEL) as SerialStatus[];
const day = (iso: string) => new Date(`${iso.slice(0, 10)}T00:00:00`).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });
const when = (iso: string) => new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: 'numeric', minute: '2-digit' });

function SerialDetail({ id, canEdit, onClose }: { id: string; canEdit: boolean; onClose: () => void }) {
  const { data: serial, isError } = useSerialNumber(id);
  const update = useUpdateSerialNumber();
  const [warranty, setWarranty] = useState<string | null>(null);
  if (isError) return <p className="text-sm text-destructive">Could not load this serial number.</p>;
  if (!serial) return <p className="text-sm text-muted-foreground">Loading…</p>;
  const value = warranty ?? serial.warrantyEnd ?? '';
  const save = () =>
    update.mutate(
      { id: serial.id, warrantyEnd: value || null },
      {
        onSuccess: () => {
          toast.success(value ? `Warranty until ${day(value)}` : 'Warranty end cleared');
          setWarranty(null);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'Could not save it')),
      },
    );
  return (
    <Card>
      <CardContent className="space-y-4 pt-6 text-sm" data-testid="serial-detail">
        <div className="flex flex-wrap items-start justify-between gap-2">
          <div>
            <p className="font-mono text-base font-semibold">{serial.serial}</p>
            <p className="text-muted-foreground">
              <span className="font-mono text-xs">{serial.product.productCode}</span> {serial.product.description}
            </p>
          </div>
          <Button variant="outline" size="sm" onClick={onClose}>
            Close
          </Button>
        </div>
        <dl className="grid gap-3 max-md:grid-cols-2 sm:grid-cols-3">
          <div>
            <dt className="text-xs text-muted-foreground">Status</dt>
            <dd>{SERIAL_STATUS_LABEL[serial.status]}</dd>
          </div>
          <div>
            <dt className="text-xs text-muted-foreground">Where</dt>
            <dd>
              {serial.shop.shopName}
              {serial.storageLocation ? ` · ${serial.storageLocation.name || serial.storageLocation.code}` : ''}
            </dd>
          </div>
          {serial.customer ? (
            <div>
              <dt className="text-xs text-muted-foreground">Sold to</dt>
              <dd>
                {serial.customer.customerName}
                {serial.soldOn ? ` · ${day(serial.soldOn)}` : ''}
              </dd>
            </div>
          ) : null}
          <div>
            <dt className="text-xs text-muted-foreground">Received on</dt>
            <dd>
              {serial.receipt ? (
                <Link className="text-primary underline" to={`/goods-receipts?record=${serial.receipt.id}`}>
                  {serial.receipt.grNumber}
                </Link>
              ) : (
                '—'
              )}
              {serial.receipt ? ` · ${day(serial.receipt.grDate)} · ${serial.receipt.supplierName}` : ''}
            </dd>
          </div>
        </dl>
        <div className="flex flex-wrap items-end gap-2">
          <div className="space-y-1">
            <Label htmlFor="serial-warranty">Warranty until</Label>
            <Input id="serial-warranty" type="date" className="w-44 max-md:w-full" value={value} disabled={!canEdit} onChange={(e) => setWarranty(e.target.value)} />
          </div>
          {canEdit ? (
            <Button size="sm" variant="outline" disabled={warranty === null || update.isPending} onClick={save}>
              Save
            </Button>
          ) : null}
        </div>
        <div className="space-y-1">
          <h2 className="font-semibold">History</h2>
          <ol className="space-y-1" data-testid="serial-history">
            {(serial.events ?? []).map((e) => (
              <li key={e.id} className="flex flex-wrap gap-x-2 border-t pt-1">
                <span className="font-medium">{SERIAL_EVENT_LABEL[e.event] ?? e.event}</span>
                {e.documentNumber ? <span className="font-mono text-xs">{e.documentNumber}</span> : null}
                {e.notes ? <span className="text-muted-foreground">{e.notes}</span> : null}
                <span className="ml-auto text-xs text-muted-foreground">{when(e.createdAt)}</span>
              </li>
            ))}
          </ol>
        </div>
      </CardContent>
    </Card>
  );
}

/** B3.7a: every serial of serialised products, found by serial or product code, with where it is and its history. */
export function SerialNumbersPage() {
  const user = useAuthStore((s) => s.user);
  const canEdit = hasPermission(user, 'shop:write');
  const [params, setParams] = useSearchParams();
  const record = params.get('record');
  const [q, setQ] = useState('');
  const [status, setStatus] = useState('');
  const list = useSerialNumbers({ q, status });
  const open = (id: string | null) => {
    const next = new URLSearchParams(params);
    if (id) next.set('record', id);
    else next.delete('record');
    setParams(next, { replace: true });
  };
  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Serial numbers" description="Each unit of a serialised product: where it is, where it came from, its warranty and history." />
        {record ? <SerialDetail id={record} canEdit={canEdit} onClose={() => open(null)} /> : null}
        <Card>
          <CardContent className="space-y-4 pt-6">
            <div className="flex flex-wrap items-center gap-2 max-md:flex-nowrap">
              <Input aria-label="Search serial numbers" placeholder="Serial, product code or customer" className="w-64 max-md:min-w-0 max-md:flex-1" value={q} onChange={(e) => setQ(e.target.value)} />
              <select aria-label="Status" className="h-9 rounded-md border border-input bg-background px-2 text-sm max-md:w-28 max-md:shrink-0" value={status} onChange={(e) => setStatus(e.target.value)}>
                <option value="">All</option>
                {STATUSES.map((s) => (
                  <option key={s} value={s}>
                    {SERIAL_STATUS_LABEL[s]}
                  </option>
                ))}
              </select>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[40rem] text-sm" data-testid="serial-list">
                <thead className="text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="py-2 font-medium">Serial</th>
                    <th className="py-2 font-medium" data-mobile-cell="wide">Product</th>
                    <th className="py-2 font-medium">Where</th>
                    <th className="py-2 font-medium" data-mobile-cell="status">Status</th>
                    <th className="py-2 font-medium">Received</th>
                    <th className="py-2 font-medium">Sold to</th>
                    <th className="py-2 font-medium">Warranty until</th>
                  </tr>
                </thead>
                <tbody>
                  {(list.data ?? []).map((s) => (
                    <tr key={s.id} className="border-t" {...rowOpenProps(() => open(s.id))}>
                      <td className="py-2">
                        <button type="button" className="font-mono text-primary underline" onClick={() => open(s.id)}>
                          {s.serial}
                        </button>
                      </td>
                      <td className="py-2">
                        <span className="font-mono text-xs">{s.product.productCode}</span> {s.product.description}
                      </td>
                      <td className="py-2">{s.shop.shopName}</td>
                      <td className="py-2">{SERIAL_STATUS_LABEL[s.status]}</td>
                      <td className="py-2">{s.receipt ? `${s.receipt.grNumber} · ${day(s.receipt.grDate)}` : '—'}</td>
                      <td className="py-2">{s.customer ? s.customer.customerName : '—'}</td>
                      <td className="py-2">{s.warrantyEnd ? day(s.warrantyEnd) : '—'}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
              {list.isError ? <p className="py-6 text-center text-sm text-destructive">Could not load serial numbers.</p> : null}
              {!list.isLoading && !list.isError && !list.data?.length ? (
                <p className="py-8 text-center text-sm text-muted-foreground">
                  No serial numbers{q || status ? ' match' : ' yet'}. Mark a product as serialised, then enter one serial per unit when you receive it.
                </p>
              ) : null}
            </div>
          </CardContent>
        </Card>
      </div>
    </AppLayout>
  );
}

export default SerialNumbersPage;

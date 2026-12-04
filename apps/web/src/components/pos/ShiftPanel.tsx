import { useState } from 'react';
import { toast } from 'sonner';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { paymentMethodLabel } from '@/components/payments/PaymentMethodField';
import { useCloseShift, useOpenShift, type PosShift } from '@/hooks/use-pos-shifts';

function money(value: string | number | null | undefined) {
  return new Intl.NumberFormat('en-IN', { style: 'currency', currency: 'INR', maximumFractionDigits: 2 }).format(Number(value ?? 0));
}
const time = (value: string) => new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });
const errorText = (error: unknown, fallback: string) => (error as { response?: { data?: { message?: string } } })?.response?.data?.message ?? fallback;

/**
 * B4b: the till's shift: open it with the cash float in the drawer, see the takings so far, and close it with
 * the counted cash (a reason when the count differs from the float plus the cash taken).
 */
export function ShiftPanel({ shopId, profile, shift, canEdit }: { shopId?: string; profile: { id: string; name: string; requiresShift?: boolean } | null; shift: PosShift | null; canEdit: boolean }) {
  const [float, setFloat] = useState('');
  const [closing, setClosing] = useState(false);
  const [counted, setCounted] = useState('');
  const [reason, setReason] = useState('');
  const openShift = useOpenShift();
  const closeShift = useCloseShift();
  const till = profile ? profile.name : 'this till';

  if (!shift) {
    return (
      <div className="flex flex-wrap items-end gap-3 rounded-lg border border-dashed p-3" data-testid="pos-shift">
        <p className="min-w-0 flex-1 text-sm text-muted-foreground">
          No shift is open on {till}.{profile?.requiresShift ? ' This till needs an open shift to sell.' : ''}
        </p>
        {canEdit ? (
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(event) => {
              event.preventDefault();
              openShift.mutate(
                { shopId, ...(profile ? { posProfileId: profile.id } : {}), openingCash: Number(float || 0) },
                { onSuccess: () => { setFloat(''); toast.success(`Shift opened on ${till}`); }, onError: (error) => toast.error(errorText(error, 'Could not open the shift')) },
              );
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="shift-float">Opening cash</Label>
              <Input id="shift-float" className="w-32" type="number" inputMode="decimal" min="0" step="0.01" placeholder="0.00" value={float} onChange={(event) => setFloat(event.target.value)} />
            </div>
            <Button type="submit" disabled={openShift.isPending}>Open shift</Button>
          </form>
        ) : null}
      </div>
    );
  }

  // Without customer_payment:read the API leaves the money out: the count is blind, and the server asks for a
  // reason only if it does not match.
  const blind = shift.expectedCash === undefined;
  const expected = Number(shift.expectedCash);
  const differs = !blind && counted !== '' && Math.abs(Number(counted) - expected) >= 0.005;
  const methods = Object.entries(shift.paymentTotals ?? {});
  return (
    <div className="space-y-3 rounded-lg border p-3" data-testid="pos-shift">
      <div className="flex flex-wrap items-center gap-x-4 gap-y-1 text-sm">
        <span className="font-medium">Shift open since {time(shift.openedAt)}{shift.openedByName ? ` · ${shift.openedByName}` : ''}</span>
        <span className="text-muted-foreground">Float {money(shift.openingCash)}</span>
        <span className="text-muted-foreground">{shift.salesCount} {shift.salesCount === 1 ? 'sale' : 'sales'} · {money(shift.salesTotal)}</span>
        {blind ? null : <span className="text-muted-foreground">Cash expected {money(shift.expectedCash)}</span>}
        {canEdit && !closing ? <Button size="sm" variant="outline" className="ml-auto" onClick={() => setClosing(true)}>Close shift</Button> : null}
      </div>
      {closing ? (
        <form
          className="space-y-3 border-t pt-3"
          aria-label="Close shift"
          onSubmit={(event) => {
            event.preventDefault();
            closeShift.mutate(
              { id: shift.id, actualCash: Number(counted), ...(differs || (blind && reason.trim()) ? { varianceReason: reason.trim() } : {}) },
              {
                onSuccess: (closed) => {
                  const variance = Number(closed.variance);
                  toast.success(closed.variance === undefined ? 'Shift closed' : `Shift closed: counted ${money(closed.actualCash)}${variance ? `, ${variance > 0 ? 'over' : 'short'} by ${money(Math.abs(variance))}` : ', as expected'}`);
                  setClosing(false); setCounted(''); setReason('');
                },
                onError: (error) => toast.error(errorText(error, 'Could not close the shift')),
              },
            );
          }}
        >
          {blind ? null : methods.length ? (
            <dl className="grid grid-cols-2 gap-x-6 gap-y-1 text-sm sm:grid-cols-4" data-testid="shift-takings">
              {methods.map(([method, amount]) => (
                <div key={method} className="flex justify-between gap-2"><dt className="text-muted-foreground">{paymentMethodLabel(method)}</dt><dd className="tabular-nums">{money(amount)}</dd></div>
              ))}
            </dl>
          ) : <p className="text-sm text-muted-foreground">No sales in this shift yet.</p>}
          <div className="flex flex-wrap items-end gap-3">
            <div className="space-y-1">
              <Label htmlFor="shift-counted">Counted cash</Label>
              <Input id="shift-counted" className="w-36" type="number" inputMode="decimal" min="0" step="0.01" required value={counted} onChange={(event) => setCounted(event.target.value)} />
            </div>
            {blind ? (
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="shift-reason">Reason, if the cash is over or short</Label>
                <Input id="shift-reason" maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
              </div>
            ) : differs ? (
              <div className="min-w-48 flex-1 space-y-1">
                <Label htmlFor="shift-reason">Why it is {Number(counted) > expected ? 'over' : 'short'} by {money(Math.abs(Number(counted) - expected))}</Label>
                <Input id="shift-reason" required maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
              </div>
            ) : null}
            <Button type="submit" disabled={closeShift.isPending || counted === '' || (differs && !reason.trim())}>Close shift</Button>
            <Button type="button" variant="ghost" onClick={() => setClosing(false)}>Cancel</Button>
          </div>
        </form>
      ) : null}
    </div>
  );
}

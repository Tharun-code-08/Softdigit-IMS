import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/StatusBadge';
import { cn } from '@/lib/cn';
import { apiData } from '@/lib/api-data';
import { formatRegionalDate } from '@/lib/format-money';

/** B4b: a till shift that opened on the store day. */
/** The money fields are left out by the API without customer_payment:read (a blind count). */
type DayShift = { id: string; status: 'OPEN' | 'CLOSED'; posProfile: { name: string } | null; openingCash: string | number; openedAt: string; closedAt: string | null; expectedCash?: string | number; actualCash?: string | number | null; variance?: string | number; varianceReason?: string | null };
type Closing = { id: string; closingDate: string; status: string; expectedCash?: number | string; actualCash?: number | string | null; variance?: number | string; varianceReason?: string | null; shifts?: DayShift[] };
const rupees = (value: string | number | null | undefined) => `₹${Number(value ?? 0).toFixed(2)}`;
const clock = (value: string) => new Date(value).toLocaleTimeString('en-IN', { hour: '2-digit', minute: '2-digit' });

/** The day's till shifts: each one's float and count, or a reminder to close it first. */
export function DayShifts({ shifts }: { shifts: DayShift[] }) {
  if (!shifts.length) return null;
  return (
    <div className="space-y-2" data-testid="closing-shifts">
      <p className="text-sm font-medium">Till shifts</p>
      <ul className="divide-y rounded-lg border text-sm">
        {shifts.map((shift) => {
          const variance = Number(shift.variance);
          return (
            <li key={shift.id} className="flex flex-wrap items-center justify-between gap-2 p-2">
              <span>{shift.posProfile?.name ?? 'Shop till'} · {clock(shift.openedAt)}{shift.closedAt ? `–${clock(shift.closedAt)}` : ''}</span>
              {shift.status === 'OPEN' ? (
                <span className="text-amber-700 dark:text-amber-400">Still open: close it on the till before submitting</span>
              ) : shift.expectedCash === undefined ? (
                <span className="tabular-nums text-muted-foreground">Float {rupees(shift.openingCash)} · closed</span>
              ) : (
                <span className="tabular-nums text-muted-foreground">
                  Float {rupees(shift.openingCash)} · expected {rupees(shift.expectedCash)} · counted {rupees(shift.actualCash)}
                  {variance ? <span className="text-foreground"> · {variance > 0 ? 'over' : 'short'} {rupees(Math.abs(variance))}{shift.varianceReason ? ` (${shift.varianceReason})` : ''}</span> : null}
                </span>
              )}
            </li>
          );
        })}
      </ul>
    </div>
  );
}
const ACTION_DONE: Record<string, string> = { approve: 'approved', reject: 'rejected', complete: 'finalized' };
export function StoreClosingPage() {
  const [rows, setRows] = useState<Closing[]>([]); const [actual, setActual] = useState(''); const [selected, setSelected] = useState<Closing | null>(null); const [busy, setBusy] = useState(false); const [reason, setReason] = useState('');
  async function load() { const response = await api.get('/store-closings'); setRows(apiData(response) ?? []); }
  useEffect(() => { void load(); }, []);
  async function open() { setBusy(true); try { const response = await api.post('/store-closings', {}); setSelected(apiData(response)); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not open store day'); } finally { setBusy(false); } }
  // Without customer_payment:read the expected cash is left out: a blind count, whose reason is optional (the server
  // asks for one only when the count does not match). Otherwise a reason is required when the count differs.
  const blind = selected?.expectedCash === undefined;
  const difference = selected && !blind && actual !== '' ? Number(actual) - Number(selected.expectedCash) : null;
  const differs = difference !== null && Math.abs(difference) >= 0.005;
  async function submit() { if (!selected) return; setBusy(true); try { await api.post(`/store-closings/${selected.id}/submit`, { actualCash: Number(actual), ...((differs || blind) && reason.trim() ? { varianceReason: reason.trim() } : {}) }); toast.success('Closing submitted for approval'); setActual(''); setReason(''); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not submit closing'); } finally { setBusy(false); } }
  async function action(path: string) { if (!selected) return; setBusy(true); try { await api.post(`/store-closings/${selected.id}/${path}`); toast.success(`Closing ${ACTION_DONE[path] ?? path}`); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? `Could not ${path} closing`); } finally { setBusy(false); } }
  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Daily store closing" description="Reconcile payment collections without changing the underlying transactions.">
          <Button variant="outline" asChild><Link to="/pos/day-summary">Day summary</Link></Button>
          <Button disabled={busy} onClick={() => void open()}>Open today’s store day</Button>
        </PageHeader>
        <Card>
          <CardHeader><CardTitle>Closing sessions</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {rows.map((row) => <button key={row.id} type="button" aria-pressed={selected?.id === row.id} className={cn('flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-left hover:bg-accent', selected?.id === row.id && 'border-primary bg-accent')} onClick={() => { setSelected(row); setActual(''); setReason(''); }}><span className="whitespace-nowrap">{formatRegionalDate(row.closingDate)}</span><StatusBadge status={row.status} compact /></button>)}
            {!rows.length && <p className="text-sm text-muted-foreground">No closing sessions yet. Open today’s store day to start reconciling cash.</p>}
          </CardContent>
        </Card>
        {selected && <Card>
          <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">Store day · {formatRegionalDate(selected.closingDate)} <StatusBadge status={selected.status} compact /></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {selected.expectedCash === undefined ? null : <p>Expected cash: <strong className="tabular-nums">₹{Number(selected.expectedCash).toFixed(2)}</strong></p>}
            {selected.actualCash !== null && selected.actualCash !== undefined ? (
              <div className="space-y-1 text-sm" data-testid="closing-count">
                <p className="tabular-nums">Counted ₹{Number(selected.actualCash).toFixed(2)}{Number(selected.variance) ? ` · ${Number(selected.variance) > 0 ? 'over' : 'short'} ₹${Math.abs(Number(selected.variance)).toFixed(2)}` : ' · matches'}</p>
                {selected.varianceReason ? <p className="text-muted-foreground">Reason: {selected.varianceReason}</p> : null}
              </div>
            ) : null}
            <DayShifts shifts={rows.find((row) => row.id === selected.id)?.shifts ?? selected.shifts ?? []} />
            {['DRAFT', 'REJECTED'].includes(selected.status) ? (
              <div className="flex flex-wrap items-end gap-3">
                <div className="w-48 space-y-2"><Label htmlFor="actual-cash">Actual counted cash</Label><Input id="actual-cash" type="number" inputMode="decimal" min="0" step="0.01" value={actual} onChange={(event) => setActual(event.target.value)} /></div>
                {differs || blind ? (
                  <div className="min-w-64 flex-1 space-y-2">
                    <Label htmlFor="closing-reason">{blind ? 'Reason, if the cash is over or short' : `Why it is ${difference! > 0 ? 'over' : 'short'} by ₹${Math.abs(difference!).toFixed(2)}`}</Label>
                    <Input id="closing-reason" required={differs} maxLength={300} value={reason} onChange={(event) => setReason(event.target.value)} />
                  </div>
                ) : null}
              </div>
            ) : null}
            <div className="flex flex-wrap gap-2">{['DRAFT', 'REJECTED'].includes(selected.status) && <Button disabled={busy || !actual || (differs && !reason.trim())} onClick={() => void submit()}>Submit closing</Button>}{selected.status === 'PENDING_APPROVAL' && <><Button disabled={busy} onClick={() => void action('approve')}>Approve</Button><Button variant="outline" disabled={busy} onClick={() => void action('reject')}>Reject</Button></>}{selected.status === 'APPROVED' && <Button disabled={busy} onClick={() => void action('complete')}>Finalize closing</Button>}</div>
          </CardContent>
        </Card>}
      </div>
    </AppLayout>
  );
}

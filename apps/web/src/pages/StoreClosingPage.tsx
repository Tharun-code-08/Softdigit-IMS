import { useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Label } from '@/components/ui/label';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/StatusBadge';
import { cn } from '@/lib/cn';
import { apiData } from '@/lib/api-data';
import { formatRegionalDate } from '@/lib/format-money';

/** B4b: a till shift that opened on the store day. */
type DayShift = { id: string; status: 'OPEN' | 'CLOSED'; posProfile: { name: string } | null; openingCash: string | number; openedAt: string; closedAt: string | null; expectedCash: string | number; actualCash: string | number | null; variance: string | number; varianceReason: string | null };
/** The figures of a day that is not submitted yet are live in the list; the answer to opening it does not have them. */
type Closing = { id: string; closingDate: string; status: string; openingCash?: string | number; cashSales?: string | number; cashRefunds?: string | number; cashExpenses?: string | number; expectedCash: string | number; actualCash?: string | number | null; rejectionReason?: string | null; shifts?: DayShift[] };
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

/** The cash the drawer should hold, and what it is made of. */
export function ExpectedCash({ day }: { day: Pick<Closing, 'openingCash' | 'cashSales' | 'cashRefunds' | 'cashExpenses' | 'expectedCash'> }) {
  const parts = [
    { label: 'Opening cash', value: rupees(day.openingCash) },
    { label: 'Cash received', value: rupees(day.cashSales) },
    { label: 'Handed back in cash', value: `− ${rupees(day.cashRefunds)}` },
    { label: 'Cash expenses and suppliers paid in cash', value: `− ${rupees(day.cashExpenses)}` },
  ];
  return (
    <dl className="max-w-md space-y-1 text-sm max-md:max-w-none" data-testid="closing-expected">
      {parts.map(({ label, value }) => (
        <div key={label} className="flex justify-between gap-3">
          <dt className="text-muted-foreground">{label}</dt>
          <dd className="whitespace-nowrap tabular-nums">{value}</dd>
        </div>
      ))}
      <div className="flex justify-between gap-3 border-t pt-2 font-medium">
        <dt>Expected cash</dt>
        <dd className="whitespace-nowrap tabular-nums">{rupees(day.expectedCash)}</dd>
      </div>
    </dl>
  );
}
const ACTION_DONE: Record<string, string> = { approve: 'approved', reject: 'rejected', complete: 'finalized' };
export function StoreClosingPage() {
  const [rows, setRows] = useState<Closing[]>([]); const [actual, setActual] = useState(''); const [selected, setSelected] = useState<Closing | null>(null); const [busy, setBusy] = useState(false);
  const [rejecting, setRejecting] = useState(false); const [why, setWhy] = useState('');
  async function load() { const response = await api.get('/store-closings'); setRows(apiData(response) ?? []); }
  useEffect(() => { void load(); }, []);
  async function open() { setBusy(true); try { const response = await api.post('/store-closings', {}); setSelected(apiData(response)); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not open store day'); } finally { setBusy(false); } }
  const shown = rows.find((row) => row.id === selected?.id) ?? selected;
  async function submit() { if (!selected || !shown) return; setBusy(true); try { await api.post(`/store-closings/${selected.id}/submit`, { actualCash: Number(actual), varianceReason: Number(actual) === Number(shown.expectedCash) ? undefined : 'Counted cash differs from expected' }); toast.success('Closing submitted for approval'); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not submit closing'); } finally { setBusy(false); } }
  async function action(path: string, body?: { reason: string }) { if (!selected) return; setBusy(true); try { await api.post(`/store-closings/${selected.id}/${path}`, body); setRejecting(false); toast.success(`Closing ${ACTION_DONE[path] ?? path}`); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? `Could not ${path} closing`); } finally { setBusy(false); } }
  /** Whoever counts again has to know why, so it is not sent without a reason. */
  function reject() {
    if (!why.trim()) { toast.error('Say why the closing is rejected'); return; }
    void action('reject', { reason: why.trim() });
  }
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
            {rows.map((row) => <button key={row.id} type="button" aria-pressed={selected?.id === row.id} className={cn('flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-left hover:bg-accent', selected?.id === row.id && 'border-primary bg-accent')} onClick={() => setSelected(row)}><span className="whitespace-nowrap">{formatRegionalDate(row.closingDate)}</span><StatusBadge status={row.status} compact /></button>)}
            {!rows.length && <p className="text-sm text-muted-foreground">No closing sessions yet. Open today’s store day to start reconciling cash.</p>}
          </CardContent>
        </Card>
        {shown && <Card>
          <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">Store day · {formatRegionalDate(shown.closingDate)} <StatusBadge status={shown.status} compact /></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            {shown.status === 'REJECTED' && shown.rejectionReason ? <p className="text-sm">Rejected: {shown.rejectionReason}</p> : null}
            <ExpectedCash day={shown} />
            <DayShifts shifts={shown.shifts ?? []} />
            <div className="max-w-xs space-y-2 max-md:max-w-none"><Label htmlFor="actual-cash">Actual counted cash</Label><Input id="actual-cash" type="number" inputMode="decimal" min="0" step="0.01" value={actual} onChange={(event) => setActual(event.target.value)} /></div>
            <div className="flex flex-wrap gap-2 max-md:[&>button]:min-h-11 max-md:[&>button]:flex-1">{['DRAFT', 'REJECTED'].includes(shown.status) && <Button disabled={busy || !actual} onClick={() => void submit()}>Submit closing</Button>}{shown.status === 'PENDING_APPROVAL' && <><Button disabled={busy} onClick={() => void action('approve')}>Approve</Button><Button variant="outline" disabled={busy} onClick={() => { setWhy(''); setRejecting(true); }}>Reject</Button></>}{shown.status === 'APPROVED' && <Button disabled={busy} onClick={() => void action('complete')}>Finalize closing</Button>}</div>
          </CardContent>
        </Card>}
      </div>
      <ConfirmDialog
        open={rejecting}
        onOpenChange={setRejecting}
        title="Reject the closing"
        description={
          <div className="space-y-2">
            <p>The cash is counted again, and the closing is submitted once more.</p>
            <Input aria-label="Why it is rejected" placeholder="Why?" value={why} onChange={(event) => setWhy(event.target.value)} />
          </div>
        }
        confirmLabel="Reject"
        loading={busy}
        onConfirm={reject}
      />
    </AppLayout>
  );
}

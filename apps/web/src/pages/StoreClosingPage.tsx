import { useEffect, useState } from 'react';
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

type Closing = { id: string; closingDate: string; status: string; expectedCash: number; actualCash?: number | null };
const ACTION_DONE: Record<string, string> = { approve: 'approved', reject: 'rejected', complete: 'finalized' };
export function StoreClosingPage() {
  const [rows, setRows] = useState<Closing[]>([]); const [actual, setActual] = useState(''); const [selected, setSelected] = useState<Closing | null>(null); const [busy, setBusy] = useState(false);
  async function load() { const response = await api.get('/store-closings'); setRows(apiData(response) ?? []); }
  useEffect(() => { void load(); }, []);
  async function open() { setBusy(true); try { const response = await api.post('/store-closings', {}); setSelected(apiData(response)); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not open store day'); } finally { setBusy(false); } }
  async function submit() { if (!selected) return; setBusy(true); try { await api.post(`/store-closings/${selected.id}/submit`, { actualCash: Number(actual), varianceReason: Number(actual) === Number(selected.expectedCash) ? undefined : 'Counted cash differs from expected' }); toast.success('Closing submitted for approval'); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not submit closing'); } finally { setBusy(false); } }
  async function action(path: string) { if (!selected) return; setBusy(true); try { await api.post(`/store-closings/${selected.id}/${path}`); toast.success(`Closing ${ACTION_DONE[path] ?? path}`); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? `Could not ${path} closing`); } finally { setBusy(false); } }
  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Daily store closing" description="Reconcile payment collections without changing the underlying transactions.">
          <Button disabled={busy} onClick={() => void open()}>Open today’s store day</Button>
        </PageHeader>
        <Card>
          <CardHeader><CardTitle>Closing sessions</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {rows.map((row) => <button key={row.id} type="button" aria-pressed={selected?.id === row.id} className={cn('flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-left hover:bg-accent', selected?.id === row.id && 'border-primary bg-accent')} onClick={() => setSelected(row)}><span className="whitespace-nowrap">{new Date(row.closingDate).toLocaleDateString()}</span><StatusBadge status={row.status} compact /></button>)}
            {!rows.length && <p className="text-sm text-muted-foreground">No closing sessions yet. Open today’s store day to start reconciling cash.</p>}
          </CardContent>
        </Card>
        {selected && <Card>
          <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">Store day · {new Date(selected.closingDate).toLocaleDateString()} <StatusBadge status={selected.status} compact /></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <p>Expected cash: <strong className="tabular-nums">₹{Number(selected.expectedCash ?? 0).toFixed(2)}</strong></p>
            <div className="max-w-xs space-y-2"><Label htmlFor="actual-cash">Actual counted cash</Label><Input id="actual-cash" type="number" inputMode="decimal" min="0" step="0.01" value={actual} onChange={(event) => setActual(event.target.value)} /></div>
            <div className="flex flex-wrap gap-2">{['DRAFT', 'REJECTED'].includes(selected.status) && <Button disabled={busy || !actual} onClick={() => void submit()}>Submit closing</Button>}{selected.status === 'PENDING_APPROVAL' && <><Button disabled={busy} onClick={() => void action('approve')}>Approve</Button><Button variant="outline" disabled={busy} onClick={() => void action('reject')}>Reject</Button></>}{selected.status === 'APPROVED' && <Button disabled={busy} onClick={() => void action('complete')}>Finalize closing</Button>}</div>
          </CardContent>
        </Card>}
      </div>
    </AppLayout>
  );
}

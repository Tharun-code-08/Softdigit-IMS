import { SerialPicker } from '@/components/serials/SerialPicker';
import { serialNeed } from '@/hooks/use-serial-numbers';
import { useModuleUsable } from '@/hooks/use-module-config';
import { useEffect, useRef, useState } from 'react';
import { api } from '@/api/client';
import { useUsers } from '@/hooks/use-users';
import { useAuthStore } from '@/store/authStore';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared/page-header';
import { StatusBadge } from '@/components/StatusBadge';
import { cn } from '@/lib/cn';
import { apiData } from '@/lib/api-data';

type Stocktake = { id: string; sessionNumber: string; status: string; shopId?: string; items: Array<{ id: string; productId: string; countedQty: number; expectedQty?: number | null; serialNumbers?: string[]; serialTracked?: number; serialOnHand?: number; product?: { productCode: string; description: string; isSerialised?: boolean } }> };

const ACTION_DONE: Record<string, string> = { submit: 'submitted for approval', approve: 'approved', reject: 'rejected', post: 'posted' };

export function StocktakePage() {
  const user = useAuthStore((state) => state.user);
  const users = useUsers();
  const [rows, setRows] = useState<Stocktake[]>([]);
  const [approver, setApprover] = useState('');
  const [selected, setSelected] = useState<Stocktake | null>(null);
  const [busy, setBusy] = useState(false);
  // B3.7d: a serialised product's difference is counted by serial: the ones missing, or the ones found.
  const serialsOn = useModuleUsable()('serials');
  // Serials are saved on their own (never with the count), a moment after typing stops; Submit and Post (and leaving
  // the page) save any still waiting first.
  const serialTimers = useRef(new Map<string, ReturnType<typeof setTimeout>>());
  const pendingSerials = useRef(new Map<string, { sessionId: string; serialNumbers: string[] }>());
  const serialSaves = useRef(new Map<string, number>());
  const inFlight = useRef(new Map<string, Promise<void>>());
  const apiMessage = (error: any, fallback: string) => error?.response?.data?.error?.message ?? error?.response?.data?.message ?? fallback;
  function saveSerials(itemId: string): Promise<void> {
    clearTimeout(serialTimers.current.get(itemId));
    serialTimers.current.delete(itemId);
    const pending = pendingSerials.current.get(itemId);
    if (!pending) return inFlight.current.get(itemId) ?? Promise.resolve();
    pendingSerials.current.delete(itemId);
    const seq = (serialSaves.current.get(itemId) ?? 0) + 1;
    serialSaves.current.set(itemId, seq);
    // One save per line at a time, in order: a newer one waits for the one before it.
    const before = inFlight.current.get(itemId) ?? Promise.resolve();
    const run = before
      .catch(() => undefined)
      .then(() => api.patch(`/stocktakes/${pending.sessionId}/items/${itemId}`, { serialNumbers: pending.serialNumbers }))
      .then(
        () => undefined,
        (error: any) => {
          const latest = serialSaves.current.get(itemId) === seq;
          // A save the server refused (the count changed meanwhile, say) is dropped; one lost on the way (no answer or
          // a server error) is kept waiting so Submit or Post tries it again. Only the latest edit counts: an older
          // one never comes back over a newer one.
          const status = error?.response?.status as number | undefined;
          if (latest && (!status || status >= 500) && !pendingSerials.current.has(itemId)) pendingSerials.current.set(itemId, pending);
          if (latest) toast.error(apiMessage(error, 'Could not save the serials'));
          throw error;
        },
      );
    inFlight.current.set(itemId, run);
    void run.finally(() => {
      if (inFlight.current.get(itemId) === run) inFlight.current.delete(itemId);
    }).catch(() => undefined);
    return run;
  }
  // Saves what is waiting or under way for one session's lines (another session's saves never hold this one up).
  // Serials still waiting to save, shown over what the server returned.
  function withPending(sessions: Stocktake[]): Stocktake[] {
    return sessions.map((session) => ({ ...session, items: session.items.map((item) => { const pending = pendingSerials.current.get(item.id); return pending && pending.sessionId === session.id ? { ...item, serialNumbers: pending.serialNumbers } : item; }) }));
  }
  async function flushSerials(sessionId: string) {
    const lines = new Set(rows.concat(selected ? [selected] : []).filter((row) => row.id === sessionId).flatMap((row) => row.items.map((item) => item.id)));
    const ids = new Set([...pendingSerials.current.keys(), ...inFlight.current.keys()].filter((itemId) => lines.has(itemId) || pendingSerials.current.get(itemId)?.sessionId === sessionId));
    for (const itemId of ids) await saveSerials(itemId);
  }
  function updateSerials(item: Stocktake['items'][number], serialNumbers: string[]) {
    if (!selected) return;
    const sessionId = selected.id;
    const apply = (session: Stocktake) => (session.id === sessionId ? { ...session, items: session.items.map((row) => (row.id === item.id ? { ...row, serialNumbers } : row)) } : session);
    setSelected((current) => (current ? apply(current) : current));
    setRows((current) => current.map(apply));
    pendingSerials.current.set(item.id, { sessionId, serialNumbers });
    clearTimeout(serialTimers.current.get(item.id));
    serialTimers.current.set(item.id, setTimeout(() => void saveSerials(item.id).catch(() => undefined), 500));
  }
  // Leaving the page still saves what is waiting (through a ref, so the cleanup sees the latest function).
  const saveSerialsRef = useRef(saveSerials);
  saveSerialsRef.current = saveSerials;
  useEffect(() => () => { for (const itemId of [...pendingSerials.current.keys()]) void saveSerialsRef.current(itemId).catch(() => undefined); }, []);
  async function load() { const response = await api.get('/stocktakes'); setRows(apiData(response) ?? []); }
  useEffect(() => { void load(); }, []);
  async function create() { if (!approver) return toast.error('Choose an approver'); setBusy(true); try { await api.post('/stocktakes', { approvalAssigneeId: approver, countType: 'FULL' }); toast.success('Stocktake created'); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not create stocktake'); } finally { setBusy(false); } }
  async function updateItem(item: Stocktake['items'][number], value: string) { if (!selected) return; const quantity = Number(value); const sessionId = selected.id; try { await api.patch(`/stocktakes/${sessionId}/items/${item.id}`, { countedQty: quantity }); } catch (error: any) { toast.error(apiMessage(error, 'Could not save the count')); return; } const apply = (session: Stocktake) => (session.id === sessionId ? { ...session, status: 'COUNTING', items: session.items.map((row) => row.id === item.id ? { ...row, countedQty: quantity } : row) } : session); setSelected((current) => current ? apply(current) : current); setRows((current) => current.map(apply)); }
  async function action(path: string, body?: unknown) {
    if (!selected) return;
    const sessionId = selected.id;
    setBusy(true);
    try {
      await flushSerials(sessionId);
    } catch {
      // Not saved: show what the server holds now, with the edits still waiting to save on top, so the line can be corrected.
      const fresh: Stocktake[] = withPending(apiData(await api.get('/stocktakes').catch(() => ({ data: { data: rows } }))) ?? rows);
      setRows(fresh);
      setSelected(fresh.find((row) => row.id === sessionId) ?? null);
      setBusy(false);
      return;
    }
    try {
      await api.post(`/stocktakes/${sessionId}/${path}`, body);
      toast.success(`Stocktake ${ACTION_DONE[path] ?? path}`);
      await load();
      setSelected(null);
    } catch (error: any) {
      toast.error(apiMessage(error, `Could not ${path} stocktake`));
      // What the server holds now (serials held, statuses), so the right correction is offered.
      const fresh: Stocktake[] = withPending(apiData(await api.get('/stocktakes').catch(() => ({ data: { data: rows } }))) ?? rows);
      setRows(fresh);
      setSelected(fresh.find((row) => row.id === sessionId) ?? null);
    } finally {
      setBusy(false);
    }
  }
  return (
    <AppLayout>
      <div className="space-y-6">
        <PageHeader title="Stocktake" description="Count physical stock without changing balances until an authorised approver posts the variance." />
        <Card>
          <CardHeader><CardTitle>Start a count</CardTitle></CardHeader>
          <CardContent className="flex flex-wrap items-end gap-3">
            <div className="w-full space-y-2 sm:w-64">
              <Label htmlFor="stocktake-approver">Approver</Label>
              <Select value={approver} onValueChange={setApprover}>
                <SelectTrigger id="stocktake-approver"><SelectValue placeholder="Choose approver" /></SelectTrigger>
                <SelectContent>{(users.data ?? []).filter((entry: any) => entry.id !== user?.id && entry.isActive !== false).map((entry: any) => <SelectItem key={entry.id} value={entry.id}>{entry.name} · {typeof entry.role === 'string' ? entry.role : entry.role?.name}</SelectItem>)}</SelectContent>
              </Select>
            </div>
            <Button disabled={busy} onClick={() => void create()}>Start full count</Button>
          </CardContent>
        </Card>
        <Card>
          <CardHeader><CardTitle>Recent stocktakes</CardTitle></CardHeader>
          <CardContent className="space-y-3">
            {rows.map((row) => <button key={row.id} type="button" aria-pressed={selected?.id === row.id} className={cn('flex w-full flex-wrap items-center justify-between gap-3 rounded-lg border p-3 text-left hover:bg-accent', selected?.id === row.id && 'border-primary bg-accent')} onClick={() => setSelected(row)}><span><strong className="whitespace-nowrap">{row.sessionNumber}</strong><span className="ml-3 text-sm text-muted-foreground">{row.items.length} items</span></span><StatusBadge status={row.status} compact /></button>)}
            {!rows.length && <p className="text-sm text-muted-foreground">No stocktakes yet. Choose an approver above and start a full count.</p>}
          </CardContent>
        </Card>
        {selected && <Card>
          <CardHeader><CardTitle className="flex flex-wrap items-center gap-2">{selected.sessionNumber} <StatusBadge status={selected.status} compact /></CardTitle></CardHeader>
          <CardContent className="space-y-4">
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Product</th><th className="p-2 text-right">Snapshot</th><th className="p-2 text-right">Counted</th></tr></thead><tbody>{selected.items.map((item) => <tr key={item.id} className="border-b"><td className="p-2">{item.product?.description ?? item.productId}<div className="whitespace-nowrap text-xs text-muted-foreground">{item.product?.productCode}</div></td><td className="p-2 text-right tabular-nums">{item.expectedQty ?? 0}</td><td className="p-2"><Input className="ml-auto w-28 text-right tabular-nums" type="number" min="0" inputMode="decimal" aria-label={`Counted quantity for ${item.product?.description ?? item.productId}`} value={item.countedQty} disabled={!['DRAFT', 'COUNTING', 'REJECTED'].includes(selected.status)} onChange={(event) => void updateItem(item, event.target.value)} />{(() => { const shopId = selected.shopId ?? user?.shopId; if (!serialsOn || !item.product?.isSerialised || !shopId || !['DRAFT', 'COUNTING', 'REJECTED', 'APPROVED'].includes(selected.status)) return null; const { kind, need, extra } = serialNeed(item); if (need === 0 && extra === 0 && !(item.serialNumbers ?? []).length) return null; const name = item.product?.description ?? item.productId; return <div className={cn('ml-auto mt-1 w-56', busy && 'pointer-events-none opacity-60')} aria-busy={busy}>{selected.status === 'APPROVED' ? <p className="text-[11px] text-muted-foreground">Approved: only the serials can still be corrected.</p> : null}<SerialPicker productId={item.productId} shopId={shopId} quantity={kind === 'missing' ? need : extra} value={item.serialNumbers ?? []} onChange={(serials) => { if (!busy) updateSerials(item, serials); }} label={kind === 'missing' ? `Serials missing for ${name}` : `Serials found for ${name}`} showStock={kind === 'missing'} /><p className="text-[11px] text-muted-foreground">{kind === 'missing' ? `${item.serialTracked ?? 0} held by serial, ${serialNeed(item).after} in stock after the count: name at least ${need} missing.` : `Optional: name up to ${extra} unit${extra === 1 ? '' : 's'} that ${extra === 1 ? 'has' : 'have'} no serial in stock here.`}</p></div>; })()}</td></tr>)}</tbody></table></div>
            <div className="flex flex-wrap gap-2">{['DRAFT', 'COUNTING', 'REJECTED'].includes(selected.status) && <Button disabled={busy} onClick={() => void action('submit')}>Submit for approval</Button>}{selected.status === 'PENDING_APPROVAL' && <><Button disabled={busy} onClick={() => void action('approve')}>Approve</Button><Button variant="outline" disabled={busy} onClick={() => void action('reject', { reason: 'Needs recount' })}>Reject</Button></>}{selected.status === 'APPROVED' && <Button disabled={busy} onClick={() => void action('post')}>Post variance</Button>}</div>
          </CardContent>
        </Card>}
      </div>
    </AppLayout>
  );
}

import { useEffect, useState } from 'react';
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

type Stocktake = { id: string; sessionNumber: string; status: string; items: Array<{ id: string; productId: string; countedQty: number; expectedQty?: number | null; product?: { productCode: string; description: string } }> };

const ACTION_DONE: Record<string, string> = { submit: 'submitted for approval', approve: 'approved', reject: 'rejected', post: 'posted' };

export function StocktakePage() {
  const user = useAuthStore((state) => state.user);
  const users = useUsers();
  const [rows, setRows] = useState<Stocktake[]>([]);
  const [approver, setApprover] = useState('');
  const [selected, setSelected] = useState<Stocktake | null>(null);
  const [busy, setBusy] = useState(false);
  async function load() { const response = await api.get('/stocktakes'); setRows(apiData(response) ?? []); }
  useEffect(() => { void load(); }, []);
  async function create() { if (!approver) return toast.error('Choose an approver'); setBusy(true); try { await api.post('/stocktakes', { approvalAssigneeId: approver, countType: 'FULL' }); toast.success('Stocktake created'); await load(); } catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not create stocktake'); } finally { setBusy(false); } }
  async function updateItem(item: Stocktake['items'][number], value: string) { if (!selected) return; const quantity = Number(value); await api.patch(`/stocktakes/${selected.id}/items/${item.id}`, { countedQty: quantity }); setSelected((current) => current ? { ...current, status: 'COUNTING', items: current.items.map((row) => row.id === item.id ? { ...row, countedQty: quantity } : row) } : current); }
  async function action(path: string, body?: unknown) { if (!selected) return; setBusy(true); try { await api.post(`/stocktakes/${selected.id}/${path}`, body); toast.success(`Stocktake ${ACTION_DONE[path] ?? path}`); await load(); const refreshed = await api.get('/stocktakes'); setRows(apiData(refreshed) ?? []); setSelected(null); } catch (error: any) { toast.error(error?.response?.data?.message ?? `Could not ${path} stocktake`); } finally { setBusy(false); } }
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
                <SelectContent>{(users.data ?? []).filter((entry: any) => entry.id !== user?.id && entry.isActive !== false).map((entry: any) => <SelectItem key={entry.id} value={entry.id}>{entry.name} · {entry.role}</SelectItem>)}</SelectContent>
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
            <div className="overflow-x-auto"><table className="w-full text-sm"><thead><tr className="border-b text-left"><th className="p-2">Product</th><th className="p-2 text-right">Snapshot</th><th className="p-2 text-right">Counted</th></tr></thead><tbody>{selected.items.map((item) => <tr key={item.id} className="border-b"><td className="p-2">{item.product?.description ?? item.productId}<div className="whitespace-nowrap text-xs text-muted-foreground">{item.product?.productCode}</div></td><td className="p-2 text-right tabular-nums">{item.expectedQty ?? 0}</td><td className="p-2"><Input className="ml-auto w-28 text-right tabular-nums" type="number" min="0" inputMode="decimal" aria-label={`Counted quantity for ${item.product?.description ?? item.productId}`} value={item.countedQty} disabled={!['DRAFT', 'COUNTING'].includes(selected.status)} onChange={(event) => void updateItem(item, event.target.value)} /></td></tr>)}</tbody></table></div>
            <div className="flex flex-wrap gap-2">{['DRAFT', 'COUNTING', 'REJECTED'].includes(selected.status) && <Button disabled={busy} onClick={() => void action('submit')}>Submit for approval</Button>}{selected.status === 'PENDING_APPROVAL' && <><Button disabled={busy} onClick={() => void action('approve')}>Approve</Button><Button variant="outline" disabled={busy} onClick={() => void action('reject', { reason: 'Needs recount' })}>Reject</Button></>}{selected.status === 'APPROVED' && <Button disabled={busy} onClick={() => void action('post')}>Post variance</Button>}</div>
          </CardContent>
        </Card>}
      </div>
    </AppLayout>
  );
}

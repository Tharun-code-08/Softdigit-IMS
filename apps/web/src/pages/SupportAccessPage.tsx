import { useCallback, useEffect, useState } from 'react';
import { ShieldCheck } from '@/components/ui/icons';
import { api } from '@/api/client';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Textarea } from '@/components/ui/textarea';
import { toast } from 'sonner';

type SupportSession = {
  id: string; status: string; justification: string; startsAt: string; expiresAt: string;
  requestedPermissions: string[]; requestedResources: string[];
  operator: { name: string; email: string };
};

export function SupportAccessPage() {
  const [sessions, setSessions] = useState<SupportSession[]>([]);
  const [busy, setBusy] = useState<string | null>(null);
  const [reason, setReason] = useState('');
  const load = useCallback(async () => {
    try { const response = await api.get('/support-sessions'); setSessions(response.data?.data?.data ?? response.data?.data ?? []); }
    catch (error: any) { toast.error(error?.response?.data?.message ?? 'Could not load support access sessions'); }
  }, []);
  useEffect(() => { void load(); }, [load]);
  const act = async (session: SupportSession, action: 'approve' | 'reject' | 'revoke') => {
    setBusy(session.id);
    try { await api.post(`/support-sessions/${session.id}/${action}`, reason.trim() ? { reason: reason.trim() } : {}); toast.success(`Support session ${action}d`); setReason(''); await load(); }
    catch (error: any) { toast.error(error?.response?.data?.message ?? `Could not ${action} support session`); }
    finally { setBusy(null); }
  };
  return <div className="mx-auto max-w-5xl space-y-6 p-6">
    <div><p className="text-sm text-muted-foreground">Security</p><h1 className="flex items-center gap-2 text-2xl font-semibold"><ShieldCheck className="h-6 w-6" />Support access</h1><p className="text-sm text-muted-foreground">Review time-limited, purpose-bound diagnostic access to your organisation.</p></div>
    <Card><CardHeader><CardTitle>Tenant administrator controls</CardTitle></CardHeader><CardContent className="space-y-3"><Textarea value={reason} onChange={(event) => setReason(event.target.value)} placeholder="Optional approval, rejection, or revocation reason" /><p className="text-xs text-muted-foreground">Support access never grants permanent permissions. Active access expires automatically and can be revoked immediately.</p></CardContent></Card>
    <div className="space-y-3">{sessions.map((session) => <Card key={session.id}><CardContent className="space-y-3 p-5"><div className="flex flex-wrap items-start justify-between gap-3"><div><p className="font-medium">{session.operator?.name ?? 'Support operator'}</p><p className="text-sm text-muted-foreground">{session.operator?.email}</p></div><span className="rounded-full bg-muted px-3 py-1 text-xs font-medium">{session.status}</span></div><p className="text-sm">{session.justification}</p><dl className="grid gap-2 text-sm sm:grid-cols-2"><div><dt className="text-muted-foreground">Access window</dt><dd>{new Date(session.startsAt).toLocaleString()} – {new Date(session.expiresAt).toLocaleString()}</dd></div><div><dt className="text-muted-foreground">Requested diagnostics</dt><dd>{session.requestedPermissions?.join(', ') || 'None'}</dd></div></dl><div className="flex flex-wrap gap-2">{session.status === 'PENDING_APPROVAL' && <><Button disabled={busy === session.id} onClick={() => void act(session, 'approve')}>Approve access</Button><Button variant="outline" disabled={busy === session.id} onClick={() => void act(session, 'reject')}>Reject</Button></>}{['APPROVED', 'ACTIVE'].includes(session.status) && <Button variant="destructive" disabled={busy === session.id} onClick={() => void act(session, 'revoke')}>Revoke now</Button>}</div></CardContent></Card>)}{sessions.length === 0 && <Card><CardContent className="p-6 text-sm text-muted-foreground">No support access requests have been made for this organisation.</CardContent></Card>}</div>
  </div>;
}

export default SupportAccessPage;

import { useEffect, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';
import { editIn, removeRow, useOptimisticMutation, within } from '@/lib/optimistic';

/** Admin -> Sessions and security (B1.2): who can sign in, with two-step status, and every live session. */

export type LiveSession = { id: string; ip: string | null; userAgent: string | null; createdAt: string; lastSeenAt: string; expiresAt: string | null; current?: boolean; restored?: boolean };
export type SecurityUser = {
  id: string;
  name: string;
  email: string;
  role: string;
  mfaEnabled: boolean;
  mfaRequired: boolean;
  lastLoginAt: string | null;
  sessions: LiveSession[];
};

export type SessionPolicy = { idleTimeoutHours: number; maxSessionsPerUser: number };
export type SoleOperator = { userId: string; name: string; journals: number; approvals: number } | null;
type Overview = { users: SecurityUser[]; policy: SessionPolicy; soleOperator: SoleOperator };

const body = <T,>(res: { data: unknown }) => apiData<T>(res);

function when(iso: string | null): string {
  if (!iso) return 'Never';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** "Chrome on Windows" from a user agent; the raw string when nothing matches. */
export function deviceLabel(userAgent: string | null): string {
  if (!userAgent) return 'Unknown device';
  const browser = /Edg\//.test(userAgent) ? 'Edge' : /Chrome\//.test(userAgent) ? 'Chrome' : /Firefox\//.test(userAgent) ? 'Firefox' : /Safari\//.test(userAgent) ? 'Safari' : null;
  const os = /Windows/.test(userAgent) ? 'Windows' : /Android/.test(userAgent) ? 'Android' : /iPhone|iPad/.test(userAgent) ? 'iOS' : /Mac OS X/.test(userAgent) ? 'macOS' : /Linux/.test(userAgent) ? 'Linux' : null;
  if (browser && os) return `${browser} on ${os}`;
  return browser ?? os ?? userAgent.slice(0, 60);
}

export function SecuritySessionsPage() {
  const qc = useQueryClient();
  const overview = useQuery({
    queryKey: ['auth', 'security-overview'],
    queryFn: async () => body<Overview>(await api.get('/auth/security-overview')),
  });
  const mine = useQuery({
    queryKey: ['auth', 'sessions'],
    queryFn: async () => body<{ sessions: LiveSession[] }>(await api.get('/auth/sessions')),
  });
  const refresh = () => {
    void qc.invalidateQueries({ queryKey: ['auth', 'security-overview'] });
    void qc.invalidateQueries({ queryKey: ['auth', 'sessions'] });
  };
  const revoke = useOptimisticMutation({
    mutationFn: async (id: string) => api.delete(`/auth/sessions/${id}`),
    optimistic: (id) => [
      { key: ['auth', 'sessions'], update: removeRow(id) },
      { key: ['auth', 'security-overview'], update: within('sessions', removeRow(id)) },
    ],
    onSuccess: () => {
      toast.success('Session signed out.');
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not sign out that session.')),
  });
  const revokeAll = useOptimisticMutation({
    mutationFn: async (userId: string) => api.post(`/auth/users/${userId}/sessions/revoke-all`),
    optimistic: (userId) => editIn<Overview>(['auth', 'security-overview'], (data) => ({ ...data, users: data.users.map((u) => (u.id === userId ? { ...u, sessions: [] } : u)) })),
    onSuccess: () => {
      toast.success('All of their sessions are signed out.');
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not sign them out.')),
  });

  const [idleHours, setIdleHours] = useState('');
  const [maxSessions, setMaxSessions] = useState('');
  const policy = overview.data?.policy;
  useEffect(() => {
    if (!policy) return;
    setIdleHours(String(policy.idleTimeoutHours));
    setMaxSessions(String(policy.maxSessionsPerUser));
  }, [policy]);
  const savePolicy = useMutation({
    mutationFn: async (next: SessionPolicy) => api.put('/auth/session-policy', next),
    onSuccess: () => {
      toast.success('Session rules saved.');
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'Could not save the session rules.')),
  });
  const submitPolicy = (event: React.FormEvent) => {
    event.preventDefault();
    const next = { idleTimeoutHours: Number(idleHours), maxSessionsPerUser: Number(maxSessions) };
    if (!Number.isInteger(next.idleTimeoutHours) || next.idleTimeoutHours < 0 || next.idleTimeoutHours > 720) {
      toast.error('Idle timeout must be a whole number of hours from 0 to 720.');
      return;
    }
    if (!Number.isInteger(next.maxSessionsPerUser) || next.maxSessionsPerUser < 0 || next.maxSessionsPerUser > 20) {
      toast.error('Session limit must be a whole number from 0 to 20.');
      return;
    }
    savePolicy.mutate(next);
  };
  const sole = overview.data?.soleOperator ?? null;

  const currentId = mine.data?.sessions.find((s) => s.current)?.id;
  const users = overview.data?.users ?? [];
  const missingMfa = users.filter((u) => u.mfaRequired && !u.mfaEnabled);

  return (
    <AppLayout active="Settings">
      <PageHeader title="Sessions and security" description="Who can sign in, whether they use two-step verification, and every device signed in now" />
      {overview.isError ? (
        <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(overview.error, 'Could not load sessions.')}</p>
      ) : null}
      {missingMfa.length > 0 ? (
        <Card className="mb-4 border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-950/30" data-testid="mfa-missing">
          <CardContent className="py-3 text-sm">
            <strong>Two-step verification missing.</strong> {missingMfa.map((u) => u.name).join(', ')} must set up an authenticator app; they are asked to at their next sign-in.
          </CardContent>
        </Card>
      ) : null}
      {sole ? (
        <Card className="mb-4 border-amber-300 bg-amber-50 dark:border-amber-500/30 dark:bg-amber-950/30" data-testid="separation-of-duties">
          <CardContent className="py-3 text-sm">
            <strong>One person does all the posting and approving.</strong> In the last 90 days {sole.name} posted every journal entry ({sole.journals}) and decided every approval ({sole.approvals}). Ask someone else to approve, so no entry is checked only by the person who made it.
          </CardContent>
        </Card>
      ) : null}
      <Card className="mb-4">
        <CardHeader>
          <CardTitle>Session rules</CardTitle>
        </CardHeader>
        <CardContent>
          <form onSubmit={submitPolicy} className="grid gap-3 sm:grid-cols-[1fr_1fr_auto] sm:items-end">
            <div className="space-y-1">
              <Label htmlFor="idle-hours">Sign out after this many hours without activity</Label>
              <Input id="idle-hours" type="number" min={0} max={720} value={idleHours} onChange={(e) => setIdleHours(e.target.value)} />
              <p className="text-xs text-muted-foreground">0 (the default) keeps people signed in until they log out. Background refreshes do not count as activity.</p>
            </div>
            <div className="space-y-1">
              <Label htmlFor="max-sessions">Devices one person may use at once</Label>
              <Input id="max-sessions" type="number" min={0} max={20} value={maxSessions} onChange={(e) => setMaxSessions(e.target.value)} />
              <p className="text-xs text-muted-foreground">0 means no limit. Signing in on another device signs out the oldest.</p>
            </div>
            <Button type="submit" disabled={!policy || savePolicy.isPending}>Save rules</Button>
          </form>
        </CardContent>
      </Card>
      <Card>
        <CardHeader>
          <CardTitle>People and sessions</CardTitle>
        </CardHeader>
        <CardContent className="space-y-4">
          {overview.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
          {users.map((u) => (
            <section key={u.id} aria-label={u.name} className="rounded-md border p-3 max-md:rounded-none max-md:border-0 max-md:p-0 max-md:not-first:border-t max-md:not-first:pt-4">
              <div className="flex flex-wrap items-center gap-2">
                <strong>{u.name}</strong>
                <span className="text-sm text-muted-foreground">{u.email}</span>
                <Badge variant="outline">{u.role}</Badge>
                {u.mfaEnabled ? <Badge variant="success">Two-step on</Badge> : <Badge variant={u.mfaRequired ? 'warning' : 'outline'}>{u.mfaRequired ? 'Two-step required, not set up' : 'Two-step off'}</Badge>}
                <span className="text-xs text-muted-foreground">Last sign-in {when(u.lastLoginAt)}</span>
                {u.sessions.length > 1 ? (
                  <Button size="sm" variant="outline" className="ml-auto" disabled={revokeAll.isPending} onClick={() => revokeAll.mutate(u.id)}>
                    Sign out everywhere
                  </Button>
                ) : null}
              </div>
              {u.sessions.length === 0 ? (
                <p className="mt-2 text-sm text-muted-foreground">Not signed in anywhere.</p>
              ) : (
                <ul className="mt-2 divide-y text-sm">
                  {u.sessions.map((s) => (
                    <li key={s.id} className="flex flex-wrap items-center gap-2 py-2 max-md:grid max-md:grid-cols-[minmax(0,1fr)_auto] max-md:gap-x-3 max-md:gap-y-0">
                      <span className="wrap-anywhere">{deviceLabel(s.userAgent)}</span>
                      <span className="text-muted-foreground max-md:col-start-1 max-md:text-xs">{s.ip ?? 'unknown address'}</span>
                      <span className="text-muted-foreground max-md:col-start-1 max-md:text-xs">active {when(s.lastSeenAt)}</span>
                      {s.restored ? <span className="text-muted-foreground max-md:col-start-1 max-md:text-xs">Carried over from another phone</span> : null}
                      {s.id === currentId ? (
                        <Badge variant="secondary" className="ml-auto max-md:col-start-2 max-md:row-span-3 max-md:row-start-1">This browser</Badge>
                      ) : (
                        <Button size="sm" variant="ghost" className="ml-auto max-md:col-start-2 max-md:row-span-3 max-md:row-start-1 max-md:border max-md:border-border" disabled={revoke.isPending} onClick={() => revoke.mutate(s.id)} aria-label={`Sign out ${u.name} on ${deviceLabel(s.userAgent)}`}>
                          Sign out
                        </Button>
                      )}
                    </li>
                  ))}
                </ul>
              )}
            </section>
          ))}
        </CardContent>
      </Card>
    </AppLayout>
  );
}

export default SecuritySessionsPage;

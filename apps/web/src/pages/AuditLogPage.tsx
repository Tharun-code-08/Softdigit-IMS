import { useState } from 'react';
import { useQuery } from '@tanstack/react-query';
import { toast } from 'sonner';
import { api } from '@/api/client';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useUsers } from '@/hooks/use-users';
import { getApiErrorMessage } from '@/lib/api-error';
import { apiData } from '@/lib/api-data';

/**
 * Admin -> Audit log (B1.5): the statutory edit trail. Who changed what and when,
 * filtered by person, document and date, with a CSV export of the same filter.
 */

export type AuditEntry = {
  id: string;
  action: string;
  entityType?: string | null;
  entityId?: string | null;
  oldValues?: Record<string, unknown> | null;
  newValues?: Record<string, unknown> | null;
  ipAddress?: string | null;
  reason?: string | null;
  createdAt: string;
  user?: { id: string; email?: string; name?: string } | null;
};
type AuditPage = { data: AuditEntry[]; total: number; page: number; limit: number; hasMore: boolean };

/** The kinds of change most people look for first; the API accepts any audit action. */
const ACTIONS = ['CREATE', 'UPDATE', 'DELETE', 'POST', 'APPROVE', 'REJECT', 'LOGIN', 'LOGIN_FAILED', 'PASSWORD_CHANGED', 'MFA_ENABLED', 'MFA_DISABLED', 'CREATE_USER', 'UPDATE_USER', 'DELETE_USER', 'UPDATE_ROLE', 'REVOKE_SESSION', 'EXPORT', 'EXPORT_AUDIT', 'DELETE_DATA', 'BULK_UPDATE', 'STOCK_ADJUSTMENT', 'IMPORT_COMPLETED'];

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
const PAGE_SIZE = 50;

export type AuditFilters = { userId: string; action: string; entityType: string; entityId: string; from: string; to: string };
const EMPTY: AuditFilters = { userId: '', action: '', entityType: '', entityId: '', from: '', to: '' };

/** The API's query for a filter; dates cover whole days. */
export function auditParams(f: AuditFilters): Record<string, string> {
  const p: Record<string, string> = {};
  if (f.userId) p.userId = f.userId;
  if (f.action) p.action = f.action;
  if (f.entityType.trim()) p.entityType = f.entityType.trim();
  if (f.entityId.trim()) p.entityId = f.entityId.trim();
  if (f.from) p.startDate = new Date(`${f.from}T00:00:00`).toISOString();
  if (f.to) p.endDate = new Date(`${f.to}T23:59:59.999`).toISOString();
  return p;
}

/** Request metadata recorded alongside a change; it is not part of what changed. */
const NOISE_KEYS = new Set(['requestId', 'ipAddress', 'userAgent', 'timestamp']);
const ISO_TIMESTAMP = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}/;

/** "price: 10 → 12; status: DRAFT → POSTED" for the fields that changed. */
export function changeSummary(oldValues?: Record<string, unknown> | null, newValues?: Record<string, unknown> | null): string {
  const show = (v: unknown) => (v === null || v === undefined ? '—' : typeof v === 'object' ? JSON.stringify(v) : typeof v === 'string' && ISO_TIMESTAMP.test(v) ? when(v) : String(v));
  const keys = Array.from(new Set([...Object.keys(oldValues ?? {}), ...Object.keys(newValues ?? {})]));
  const parts = keys
    .filter((k) => !NOISE_KEYS.has(k))
    // A field that was never set and is still empty ("error: —") says nothing.
    .filter((k) => !(oldValues && k in oldValues ? false : newValues?.[k] === null || newValues?.[k] === undefined))
    .filter((k) => JSON.stringify(oldValues?.[k]) !== JSON.stringify(newValues?.[k]))
    .map((k) => (oldValues && k in oldValues ? `${k}: ${show(oldValues[k])} → ${show(newValues?.[k])}` : `${k}: ${show(newValues?.[k])}`));
  const text = parts.join('; ');
  return text.length > 240 ? `${text.slice(0, 237)}…` : text;
}

/** "GOODS_RECEIPT" → "Goods receipt", matching how the Action column reads. */
function humanizeEnum(value: string) {
  const words = value.replace(/_/g, ' ').toLowerCase();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

function when(iso: string) {
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit', second: '2-digit' });
}

export function AuditLogPage() {
  const [draft, setDraft] = useState<AuditFilters>(EMPTY);
  const [filters, setFilters] = useState<AuditFilters>(EMPTY);
  const [page, setPage] = useState(1);
  const [exporting, setExporting] = useState(false);
  const users = useUsers();
  const list = useQuery({
    queryKey: ['audit', filters, page],
    queryFn: async () => {
      const res = await api.get('/audit', { params: { ...auditParams(filters), page, limit: PAGE_SIZE, sortBy: 'createdAt', sortOrder: 'desc' } });
      return (res.data?.data && Array.isArray(res.data.data) ? res.data : apiData(res)) as AuditPage;
    },
    retry: false,
  });

  const set = (key: keyof AuditFilters) => (event: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => setDraft((d) => ({ ...d, [key]: event.target.value }));
  const apply = (event: React.FormEvent) => {
    event.preventDefault();
    setPage(1);
    setFilters(draft);
  };
  const exportCsv = async () => {
    setExporting(true);
    try {
      const res = await api.get('/audit/export/csv', { params: auditParams(filters), responseType: 'blob' });
      const url = URL.createObjectURL(res.data as Blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `audit-log-${new Date().toISOString().slice(0, 10)}.csv`;
      a.click();
      URL.revokeObjectURL(url);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not export the audit log.'));
    } finally {
      setExporting(false);
    }
  };

  const rows = list.data?.data ?? [];
  const total = list.data?.total ?? 0;

  return (
    <AppLayout active="Settings">
      <PageHeader title="Audit log" description="Every recorded change: who made it, when, and what changed">
        <Button variant="outline" onClick={() => void exportCsv()} disabled={exporting || !list.data}>
          {exporting ? 'Exporting…' : 'Export CSV'}
        </Button>
      </PageHeader>
      <Card className="mb-4 max-md:border-0 max-md:bg-transparent max-md:shadow-none!">
        <CardContent className="pt-4 max-md:p-0!">
          <form onSubmit={apply} className="m-filters grid gap-3 sm:grid-cols-3 lg:grid-cols-6 lg:items-end">
            <div className="space-y-1">
              <Label htmlFor="audit-user">Person</Label>
              <select id="audit-user" className={selectClass} value={draft.userId} onChange={set('userId')}>
                <option value="">Anyone</option>
                {(users.data ?? []).map((u) => (
                  <option key={u.id} value={u.id}>{u.name}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-action">Action</Label>
              <select id="audit-action" className={selectClass} value={draft.action} onChange={set('action')}>
                <option value="">Any</option>
                {ACTIONS.map((a) => (
                  <option key={a} value={a}>{a.replace(/_/g, ' ').toLowerCase()}</option>
                ))}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-entity">Record type</Label>
              <Input id="audit-entity" placeholder="e.g. INVOICE" value={draft.entityType} onChange={set('entityType')} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-entity-id">Record id</Label>
              <Input id="audit-entity-id" value={draft.entityId} onChange={set('entityId')} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-from">From</Label>
              <Input id="audit-from" type="date" value={draft.from} onChange={set('from')} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="audit-to">To</Label>
              <Input id="audit-to" type="date" value={draft.to} onChange={set('to')} />
            </div>
            <div className="m-wide flex gap-2 sm:col-span-3 lg:col-span-6 max-md:*:flex-1">
              <Button type="submit">Show</Button>
              <Button type="button" variant="ghost" onClick={() => { setDraft(EMPTY); setFilters(EMPTY); setPage(1); }}>Clear</Button>
            </div>
          </form>
        </CardContent>
      </Card>
      {list.isError ? (
        <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(list.error, 'Could not load the audit log.')}</p>
      ) : null}
      {list.isError ? null : (<>
      <Card>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr>
                <th className="px-3 py-2">When</th>
                <th className="px-3 py-2">Who</th>
                <th className="px-3 py-2">Action</th>
                <th className="px-3 py-2">Record</th>
                <th className="px-3 py-2">What changed</th>
              </tr>
            </thead>
            <tbody>
              {list.isLoading ? (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Loading…</td></tr>
              ) : rows.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Nothing recorded for this filter.</td></tr>
              ) : (
                rows.map((r) => (
                  <tr key={r.id} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap px-3 py-2">{when(r.createdAt)}</td>
                    <td className="px-3 py-2">{r.user?.name ?? r.user?.email ?? 'System'}</td>
                    <td className="whitespace-nowrap px-3 py-2">{r.action.replace(/_/g, ' ').toLowerCase()}</td>
                    <td className="px-3 py-2">
                      <div>{r.entityType ? humanizeEnum(r.entityType) : '—'}</div>
                      {r.entityId ? <div className="font-mono text-xs text-muted-foreground">{r.entityId}</div> : null}
                    </td>
                    <td className="px-3 py-2 text-xs max-md:col-span-2">
                      {changeSummary(r.oldValues, r.newValues) || '—'}
                      {r.reason ? <div className="text-muted-foreground">Reason: {/^[A-Z][A-Z0-9_]+$/.test(r.reason) ? humanizeEnum(r.reason).toLowerCase() : r.reason}</div> : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <div className="mt-3 flex items-center gap-2 text-sm">
        <span className="text-muted-foreground">{total} entries</span>
        <Button size="sm" variant="outline" className="ml-auto" disabled={page <= 1} onClick={() => setPage((p) => p - 1)}>Newer</Button>
        <Button size="sm" variant="outline" disabled={!list.data?.hasMore} onClick={() => setPage((p) => p + 1)}>Older</Button>
      </div>
      </>)}
    </AppLayout>
  );
}

export default AuditLogPage;

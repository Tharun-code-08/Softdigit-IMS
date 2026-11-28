import { useState } from 'react';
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

/** Admin -> Email log (B1.5): document emails with their status and errors, notification mail, and a test send. */

export type DocumentEmail = {
  id: string;
  entityType: string;
  documentNumber: string;
  recipient: string;
  status: 'PENDING_PDF' | 'PENDING_SEND' | 'SENT' | 'DELIVERED' | 'FAILED' | 'BOUNCED' | 'COMPLAINED';
  trigger: string;
  attempts: number;
  lastError: string | null;
  nextRetryAt: string | null;
  sentAt: string | null;
  createdAt: string;
};
export type NotificationEmail = { id: string; templateId: string; entityType: string; recipient: string; sentAt: string; openCount: number; clickCount: number };
type EmailLog = { documents: DocumentEmail[]; notifications: NotificationEmail[]; failedCount: number; limit: number };

const STATUS_LABEL: Record<DocumentEmail['status'], string> = {
  PENDING_PDF: 'Preparing PDF',
  PENDING_SEND: 'Waiting to send',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  BOUNCED: 'Not delivered',
  COMPLAINED: 'Marked as spam',
};
const STATUS_VARIANT: Record<DocumentEmail['status'], 'success' | 'warning' | 'destructive' | 'outline'> = {
  PENDING_PDF: 'outline',
  PENDING_SEND: 'outline',
  SENT: 'success',
  DELIVERED: 'success',
  FAILED: 'destructive',
  BOUNCED: 'destructive',
  COMPLAINED: 'warning',
};

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';
const body = <T,>(res: { data: unknown }) => apiData<T>(res);

function when(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', hour: '2-digit', minute: '2-digit' });
}

/** "invoice-created" -> "Invoice created"; the test email reads as such. */
export function templateLabel(templateId: string): string {
  if (templateId === 'email-test') return 'Test email';
  const words = templateId.replace(/[-_.]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : templateId;
}

export function EmailLogPage() {
  const qc = useQueryClient();
  const [status, setStatus] = useState('');
  const [search, setSearch] = useState('');
  const [applied, setApplied] = useState({ status: '', search: '' });
  const log = useQuery({
    queryKey: ['email-log', applied],
    queryFn: async () => body<EmailLog>(await api.get('/settings/email-log', { params: { ...(applied.status ? { status: applied.status } : {}), ...(applied.search.trim() ? { search: applied.search.trim() } : {}) } })),
    retry: false,
  });
  const test = useMutation({
    mutationFn: async () => body<{ to: string; from: string }>(await api.post('/settings/email-log/test')),
    onSuccess: (r) => {
      toast.success(`Test email sent to ${r.to} from ${r.from}. Check the inbox.`);
      void qc.invalidateQueries({ queryKey: ['email-log'] });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The test email could not be sent.')),
  });

  const docs = log.data?.documents ?? [];
  const notes = log.data?.notifications ?? [];

  return (
    <AppLayout active="Settings">
      <PageHeader title="Email log" description="Documents and notifications the company has emailed, with anything that failed">
        <Button onClick={() => test.mutate()} disabled={test.isPending}>{test.isPending ? 'Sending…' : 'Send test email'}</Button>
      </PageHeader>
      {log.isError ? <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(log.error, 'Could not load the email log.')}</p> : null}
      {log.data && log.data.failedCount > 0 ? (
        <Card className="mb-4 border-red-300 bg-red-50 dark:border-red-500/30 dark:bg-red-950/30" data-testid="email-failures">
          <CardContent className="py-3 text-sm">
            <strong>{log.data.failedCount} document email{log.data.failedCount === 1 ? '' : 's'} failed.</strong> Check the error on each, fix the address or the sender settings, then send the document again.
          </CardContent>
        </Card>
      ) : null}
      <form
        className="mb-4 grid gap-3 sm:grid-cols-[200px_1fr_auto] sm:items-end"
        onSubmit={(e) => {
          e.preventDefault();
          setApplied({ status, search });
        }}
      >
        <div className="space-y-1">
          <Label htmlFor="email-status">Status</Label>
          <select id="email-status" className={selectClass} value={status} onChange={(e) => setStatus(e.target.value)}>
            <option value="">Any</option>
            {Object.entries(STATUS_LABEL).map(([value, label]) => (
              <option key={value} value={value}>{label}</option>
            ))}
          </select>
        </div>
        <div className="space-y-1">
          <Label htmlFor="email-search">Recipient or document number</Label>
          <Input id="email-search" value={search} onChange={(e) => setSearch(e.target.value)} />
        </div>
        <Button type="submit" variant="outline">Show</Button>
      </form>
      <Card className="mb-4">
        <CardHeader><CardTitle className="text-base">Document emails</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">When</th><th className="px-3 py-2">Document</th><th className="px-3 py-2">To</th><th className="px-3 py-2">Status</th><th className="px-3 py-2">Details</th></tr>
            </thead>
            <tbody>
              {log.isLoading ? (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Loading…</td></tr>
              ) : docs.length === 0 ? (
                <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">No document emails for this filter.</td></tr>
              ) : (
                docs.map((d) => (
                  <tr key={d.id} className="border-b align-top last:border-0">
                    <td className="whitespace-nowrap px-3 py-2">{when(d.sentAt ?? d.createdAt)}</td>
                    <td className="px-3 py-2"><div>{d.documentNumber}</div><div className="text-xs text-muted-foreground">{templateLabel(d.entityType)}</div></td>
                    <td className="px-3 py-2">{d.recipient}</td>
                    <td className="px-3 py-2"><Badge variant={STATUS_VARIANT[d.status]}>{STATUS_LABEL[d.status]}</Badge></td>
                    <td className="px-3 py-2 text-xs">
                      {d.lastError ? <div className="text-destructive">{d.lastError}</div> : null}
                      {d.attempts > 1 ? <div className="text-muted-foreground">{d.attempts} attempts{d.nextRetryAt ? `; next try ${when(d.nextRetryAt)}` : ''}</div> : null}
                    </td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      <Card>
        <CardHeader><CardTitle className="text-base">Notifications and tests</CardTitle></CardHeader>
        <CardContent className="overflow-x-auto p-0">
          <table className="w-full text-sm">
            <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
              <tr><th className="px-3 py-2">Sent</th><th className="px-3 py-2">Email</th><th className="px-3 py-2">To</th><th className="px-3 py-2">Opened</th></tr>
            </thead>
            <tbody>
              {notes.length === 0 ? (
                <tr><td colSpan={4} className="px-3 py-4 text-muted-foreground">No notifications sent yet.</td></tr>
              ) : (
                notes.map((n) => (
                  <tr key={n.id} className="border-b last:border-0">
                    <td className="whitespace-nowrap px-3 py-2">{when(n.sentAt)}</td>
                    <td className="px-3 py-2">{templateLabel(n.templateId)}</td>
                    <td className="px-3 py-2">{n.recipient}</td>
                    <td className="px-3 py-2">{n.openCount > 0 ? `${n.openCount}×` : '—'}</td>
                  </tr>
                ))
              )}
            </tbody>
          </table>
        </CardContent>
      </Card>
      {log.data ? <p className="mt-2 text-xs text-muted-foreground">Showing the newest {log.data.limit} of each.</p> : null}
    </AppLayout>
  );
}

export default EmailLogPage;

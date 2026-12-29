import { useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent } from '@/components/ui/card';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import {
  EMPTY_FILTERS,
  useBlockedAddresses,
  useEmailActivity,
  useEmailActivityDetail,
  useNotificationEmails,
  useRetryEmail,
  useSendTestEmail,
  useUnblockAddress,
  type ActivityFilters,
  type ActivityRow,
  type ActivityStatus,
} from '@/hooks/use-email-activity';
import { getApiErrorMessage } from '@/lib/api-error';
import { rowOpenProps } from '@/lib/row-open';
import { documentPath } from '@/lib/apps/document-links';

/** Communication -> Email activity: every email the workspace sent to customers and suppliers, with what was in it and what went wrong. */

const STATUS_LABEL: Record<ActivityStatus, string> = {
  PENDING_PDF: 'Preparing PDF',
  PENDING_SEND: 'Waiting to send',
  SENT: 'Sent',
  DELIVERED: 'Delivered',
  FAILED: 'Failed',
  BOUNCED: 'Not delivered',
  COMPLAINED: 'Marked as spam',
};
const STATUS_VARIANT: Record<ActivityStatus, 'success' | 'warning' | 'destructive' | 'outline'> = {
  PENDING_PDF: 'outline',
  PENDING_SEND: 'outline',
  SENT: 'success',
  DELIVERED: 'success',
  FAILED: 'destructive',
  BOUNCED: 'destructive',
  COMPLAINED: 'warning',
};
const STATUS_FILTERS: Array<[string, string]> = [
  ['', 'Any status'],
  ['queued', 'Waiting to send'],
  ['sent', 'Sent'],
  ['delivered', 'Delivered'],
  ['failed', 'Failed'],
  ['suppressed', 'Address blocked'],
  ['bounced', 'Not delivered'],
];
const TRIGGER_LABEL: Record<string, string> = { AUTO: 'Automatic', MANUAL: 'Sent by a person', RESEND: 'Sent again by a person' };
const SENDER_LABEL: Record<string, string> = { relay: 'SoftdigitIMS address', workspace: 'Your SoftdigitIMS address', own_smtp: 'Your own mail server', own_domain: 'Your own domain' };

const selectClass = 'h-10 w-full rounded-md border border-input bg-background px-3 text-sm';

/** "purchase-order" -> "Purchase order". */
export function typeLabel(entityType: string): string {
  const words = entityType.replace(/[-_.]+/g, ' ').trim().toLowerCase();
  return words ? words[0].toUpperCase() + words.slice(1) : entityType;
}

function when(iso: string | null) {
  if (!iso) return '—';
  const d = new Date(iso);
  return Number.isNaN(d.getTime()) ? '—' : d.toLocaleString('en-IN', { day: '2-digit', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' });
}

/** The page of a document an email was about, when it has one. */
export function emailDocumentPath(entityType: string, entityId: string | null): string | null {
  const source = entityType === 'payment' ? 'PAYMENT_RECEIPT' : entityType.toUpperCase().replace(/-/g, '_');
  return documentPath(source, entityId);
}

/** Why it failed, in words a person can act on. */
function failureAdvice(row: Pick<ActivityRow, 'failureCode' | 'lastError'>): string | null {
  switch (row.failureCode) {
    case 'SUPPRESSED':
      return 'This address bounced or reported an earlier email, so mail to it is held back. Check the address, then unblock it under Blocked addresses.';
    case 'NO_SENDER':
      return 'No sender is set up for this workspace. Open Email settings and set one up.';
    case 'PAUSED':
      return 'Sending from the SoftdigitIMS address is paused for this workspace. Contact support, or send from your own mail server.';
    case 'CAP_REACHED':
      return "Today's sending limit was reached. It resets tomorrow, or upgrade for a higher limit.";
    case 'PDF_FAILED':
      return 'The PDF could not be made. Try again in a moment.';
    default:
      return row.lastError;
  }
}

function EmailDetailSheet({ id, onClose }: { id: string | null; onClose: () => void }) {
  const detail = useEmailActivityDetail(id);
  const retry = useRetryEmail();
  const row = detail.data;
  const path = row ? emailDocumentPath(row.entityType, row.entityId) : null;

  const onRetry = async () => {
    if (!row) return;
    try {
      const result = await retry.mutateAsync(row.id);
      toast.success(result.ok ? 'The email was sent.' : result.message);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The email could not be sent.'));
    }
  };

  return (
    <Sheet open={Boolean(id)} onOpenChange={(open) => (open ? undefined : onClose())}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle>{row?.subject ?? (row ? `${typeLabel(row.entityType)} ${row.documentNumber}` : 'Email')}</SheetTitle>
          <SheetDescription>{row ? `To ${row.recipient}` : 'Loading…'}</SheetDescription>
        </SheetHeader>
        {detail.isError ? <p role="alert" className="mt-4 text-sm text-destructive">{getApiErrorMessage(detail.error, 'Could not open this email.')}</p> : null}
        {row ? (
          <div className="mt-4 space-y-4 text-sm">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant={STATUS_VARIANT[row.status]}>{STATUS_LABEL[row.status]}</Badge>
              <span className="text-muted-foreground">{TRIGGER_LABEL[row.trigger] ?? row.trigger}</span>
              {path ? (
                <Link to={path} className="ml-auto text-primary hover:underline">
                  Open {typeLabel(row.entityType).toLowerCase()} {row.documentNumber}
                </Link>
              ) : null}
            </div>

            {row.status === 'FAILED' || row.lastError ? (
              <div role="alert" className="rounded-md border border-destructive/30 bg-destructive/5 p-3">
                <p className="font-medium text-destructive">{failureAdvice(row) ?? 'This email could not be sent.'}</p>
                {row.lastError && row.lastError !== failureAdvice(row) ? <p className="mt-1 text-xs text-muted-foreground">{row.lastError}</p> : null}
              </div>
            ) : null}

            <dl className="grid grid-cols-[7rem_1fr] gap-x-3 gap-y-1.5">
              <dt className="text-muted-foreground">Created</dt>
              <dd>{when(row.createdAt)}</dd>
              <dt className="text-muted-foreground">Sent</dt>
              <dd>{when(row.sentAt)}</dd>
              <dt className="text-muted-foreground">Delivered</dt>
              <dd>{when(row.deliveredAt)}</dd>
              {row.nextRetryAt ? (
                <>
                  <dt className="text-muted-foreground">Next try</dt>
                  <dd>{when(row.nextRetryAt)}</dd>
                </>
              ) : null}
              <dt className="text-muted-foreground">Attempts</dt>
              <dd>{row.attempts}</dd>
              <dt className="text-muted-foreground">Sent from</dt>
              <dd>{row.senderMode ? (SENDER_LABEL[row.senderMode] ?? row.senderMode) : '—'}</dd>
              <dt className="text-muted-foreground">To</dt>
              <dd className="break-all">{row.recipient}</dd>
              {row.cc.length ? (
                <>
                  <dt className="text-muted-foreground">Cc</dt>
                  <dd className="break-all">{row.cc.join(', ')}</dd>
                </>
              ) : null}
              {row.bcc.length ? (
                <>
                  <dt className="text-muted-foreground">Bcc</dt>
                  <dd className="break-all">{row.bcc.join(', ')}</dd>
                </>
              ) : null}
              {row.attachmentFilename ? (
                <>
                  <dt className="text-muted-foreground">Attachment</dt>
                  <dd className="break-all">{row.attachmentFilename}</dd>
                </>
              ) : null}
            </dl>

            {row.canRetry ? (
              <Button onClick={() => void onRetry()} loading={retry.isPending} loadingLabel="Sending…">
                Try again
              </Button>
            ) : null}

            <div>
              <h3 className="mb-2 font-medium">What was sent</h3>
              {row.contentCleared ? (
                <p className="text-muted-foreground">The text of this email is no longer kept. The details above are.</p>
              ) : row.html ? (
                // Mail HTML is never run in this page: no scripts, no navigation, no access to the app.
                <iframe title="Email content" sandbox="" srcDoc={row.html} className="h-96 w-full rounded-md border bg-white" />
              ) : (
                <pre className="whitespace-pre-wrap rounded-md border bg-muted/40 p-3 text-xs">{row.text}</pre>
              )}
            </div>
          </div>
        ) : null}
      </SheetContent>
    </Sheet>
  );
}

function BlockedList() {
  const blocked = useBlockedAddresses();
  const unblock = useUnblockAddress();
  const onUnblock = async (id: string, email: string) => {
    try {
      await unblock.mutateAsync(id);
      toast.success(`${email} can receive your email again.`);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'Could not unblock this address.'));
    }
  };
  const rows = blocked.data ?? [];
  return (
    <Card>
      <CardContent className="space-y-3 pt-6">
        <p className="text-sm text-muted-foreground">
          An address lands here when an earlier email to it bounced or was reported as spam. Mail to it is held back until you unblock it. An address the mail provider itself blocks can only be cleared by support.
        </p>
        {blocked.isError ? <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(blocked.error, 'Could not load the blocked addresses.')}</p> : null}
        {blocked.isLoading ? <p className="text-sm text-muted-foreground">Loading…</p> : null}
        {!blocked.isLoading && !blocked.isError && rows.length === 0 ? <p className="text-sm text-muted-foreground">No blocked addresses.</p> : null}
        {rows.length ? (
          <ul className="divide-y rounded-md border">
            {rows.map((b) => (
              <li key={b.id} className="flex flex-wrap items-center gap-3 px-3 py-2 text-sm">
                <span className="min-w-0 flex-1 break-all font-medium">{b.email}</span>
                <span className="text-xs text-muted-foreground">{b.reason === 'COMPLAINT' ? 'Reported as spam' : b.reason === 'BOUNCE' ? 'Bounced' : 'Blocked by you'} · {when(b.createdAt)}</span>
                <Button variant="outline" size="sm" onClick={() => void onUnblock(b.id, b.email)} disabled={unblock.isPending}>
                  Unblock
                </Button>
              </li>
            ))}
          </ul>
        ) : null}
      </CardContent>
    </Card>
  );
}

function NotificationsList() {
  const notes = useNotificationEmails();
  const rows = notes.data?.notifications ?? [];
  return (
    <Card>
      <CardContent className="overflow-x-auto p-0">
        <table className="w-full text-sm">
          <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
            <tr>
              <th className="px-3 py-2">Sent</th>
              <th className="px-3 py-2">Email</th>
              <th className="px-3 py-2">To</th>
              <th className="px-3 py-2">Opened</th>
            </tr>
          </thead>
          <tbody>
            {notes.isLoading ? (
              <tr><td colSpan={4} className="px-3 py-4 text-muted-foreground">Loading…</td></tr>
            ) : rows.length === 0 ? (
              <tr><td colSpan={4} className="px-3 py-4 text-muted-foreground">No notifications sent yet.</td></tr>
            ) : (
              rows.map((n) => (
                <tr key={n.id} className="border-b last:border-0">
                  <td className="whitespace-nowrap px-3 py-2">{when(n.sentAt)}</td>
                  <td className="px-3 py-2">{n.templateId === 'email-test' ? 'Test email' : typeLabel(n.templateId)}</td>
                  <td className="px-3 py-2">{n.recipient}</td>
                  <td className="px-3 py-2">{n.openCount > 0 ? `${n.openCount}×` : '—'}</td>
                </tr>
              ))
            )}
          </tbody>
        </table>
      </CardContent>
    </Card>
  );
}

export function EmailActivityPage() {
  const [draft, setDraft] = useState<ActivityFilters>(EMPTY_FILTERS);
  const [applied, setApplied] = useState<ActivityFilters>(EMPTY_FILTERS);
  const [openId, setOpenId] = useState<string | null>(null);
  const activity = useEmailActivity(applied);
  const test = useSendTestEmail();

  const pages = activity.data?.pages ?? [];
  const rows = pages.flatMap((p) => p.items);
  const counts = pages[0]?.counts;
  const types = pages[0]?.types ?? [];
  const set = (patch: Partial<ActivityFilters>) => setDraft((d) => ({ ...d, ...patch }));

  const onTest = async () => {
    try {
      const r = await test.mutateAsync();
      toast.success(`Test email sent to ${r.to} from ${r.from}. Check the inbox.`);
    } catch (error) {
      toast.error(getApiErrorMessage(error, 'The test email could not be sent.'));
    }
  };

  return (
    <AppLayout active="Settings">
      <PageHeader title="Email activity" description="Every email your business sent to customers and suppliers: what was in it, whether it arrived, and what went wrong">
        <Button asChild variant="outline">
          <Link to="/settings?tab=customization&section=email-notifications">Email settings</Link>
        </Button>
        <Button onClick={() => void onTest()} disabled={test.isPending}>{test.isPending ? 'Sending…' : 'Send test email'}</Button>
      </PageHeader>

      {counts && (counts.failed > 0 || counts.blocked > 0) ? (
        <Card className="mb-4 border-red-300 bg-red-50 dark:border-red-500/30 dark:bg-red-950/30" data-testid="email-failures">
          <CardContent className="py-3 text-sm">
            {counts.failed > 0 ? (
              <>
                <strong>{counts.failed} email{counts.failed === 1 ? '' : 's'} failed.</strong> Open one to see why and try it again.{' '}
              </>
            ) : null}
            {counts.blocked > 0 ? <>{counts.blocked} address{counts.blocked === 1 ? ' is' : 'es are'} blocked, so mail to {counts.blocked === 1 ? 'it is' : 'them is'} held back.</> : null}
          </CardContent>
        </Card>
      ) : null}

      <Tabs defaultValue="emails">
        <TabsList className="mb-4">
          <TabsTrigger value="emails">Emails</TabsTrigger>
          <TabsTrigger value="blocked">Blocked addresses{counts?.blocked ? ` (${counts.blocked})` : ''}</TabsTrigger>
          <TabsTrigger value="notifications">Other notifications</TabsTrigger>
        </TabsList>

        <TabsContent value="emails">
          <form
            className="m-filters mb-4 grid gap-3 sm:grid-cols-2 lg:grid-cols-6 lg:items-end"
            onSubmit={(e) => {
              e.preventDefault();
              setApplied(draft);
            }}
          >
            <div className="space-y-1">
              <Label htmlFor="activity-status">Status</Label>
              <select id="activity-status" className={selectClass} value={draft.status} onChange={(e) => set({ status: e.target.value })}>
                {STATUS_FILTERS.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="activity-type">About</Label>
              <select id="activity-type" className={selectClass} value={draft.type} onChange={(e) => set({ type: e.target.value })}>
                <option value="">Anything</option>
                {types.map((t) => <option key={t} value={t}>{typeLabel(t)}</option>)}
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="activity-trigger">Sent</Label>
              <select id="activity-trigger" className={selectClass} value={draft.trigger} onChange={(e) => set({ trigger: e.target.value })}>
                <option value="">Any way</option>
                <option value="AUTO">Automatically</option>
                <option value="MANUAL">By a person</option>
                <option value="RESEND">Again by a person</option>
              </select>
            </div>
            <div className="space-y-1">
              <Label htmlFor="activity-from">From</Label>
              <Input id="activity-from" type="date" value={draft.from} max={draft.to || undefined} onChange={(e) => set({ from: e.target.value })} />
            </div>
            <div className="space-y-1">
              <Label htmlFor="activity-to">To</Label>
              <Input id="activity-to" type="date" value={draft.to} min={draft.from || undefined} onChange={(e) => set({ to: e.target.value })} />
            </div>
            <div className="m-wide space-y-1 max-md:order-first lg:col-span-4">
              <Label htmlFor="activity-search">Recipient, document number or subject</Label>
              <Input id="activity-search" value={draft.q} onChange={(e) => set({ q: e.target.value })} />
            </div>
            <div className="flex gap-2 lg:col-span-2 max-md:*:flex-1">
              <Button type="submit" variant="outline">Show</Button>
              <Button type="button" variant="ghost" onClick={() => { setDraft(EMPTY_FILTERS); setApplied(EMPTY_FILTERS); }}>Clear</Button>
            </div>
          </form>

          {activity.isError ? <p role="alert" className="mb-4 text-sm text-destructive">{getApiErrorMessage(activity.error, 'Could not load the email activity.')}</p> : null}
          <Card>
            <CardContent className="overflow-x-auto p-0">
              <table className="w-full text-sm">
                <thead className="border-b bg-muted/40 text-left text-xs uppercase text-muted-foreground">
                  <tr>
                    <th className="px-3 py-2">When</th>
                    <th className="px-3 py-2">Email</th>
                    <th className="px-3 py-2">To</th>
                    <th className="px-3 py-2">Status</th>
                    <th className="px-3 py-2">Details</th>
                  </tr>
                </thead>
                <tbody>
                  {activity.isLoading ? (
                    <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">Loading…</td></tr>
                  ) : rows.length === 0 ? (
                    <tr><td colSpan={5} className="px-3 py-4 text-muted-foreground">No emails for this filter.</td></tr>
                  ) : (
                    rows.map((r) => (
                      <tr key={r.id} className="border-b align-top last:border-0 hover:bg-muted/30" {...rowOpenProps(() => setOpenId(r.id))}>
                        <td className="whitespace-nowrap px-3 py-2 max-md:whitespace-nowrap!">{when(r.createdAt)}</td>
                        <td className="px-3 py-2">
                          <button type="button" className="text-left font-medium hover:underline" onClick={(e) => { e.stopPropagation(); setOpenId(r.id); }}>
                            {r.subject ?? `${typeLabel(r.entityType)} ${r.documentNumber}`}
                          </button>
                          <div className="text-xs text-muted-foreground">{typeLabel(r.entityType)}{r.documentNumber ? ` · ${r.documentNumber}` : ''}</div>
                        </td>
                        <td className="px-3 py-2">{r.recipient}{r.cc + r.bcc > 0 ? <span className="text-xs text-muted-foreground"> +{r.cc + r.bcc}</span> : null}</td>
                        <td className="px-3 py-2"><Badge variant={STATUS_VARIANT[r.status]}>{STATUS_LABEL[r.status]}</Badge></td>
                        <td className="px-3 py-2 text-xs max-md:col-span-2">
                          {r.status === 'FAILED' || r.lastError ? <div className="text-destructive">{failureAdvice(r)}</div> : null}
                          {r.attempts > 1 ? <div className="text-muted-foreground">{r.attempts} attempts{r.nextRetryAt ? `; next try ${when(r.nextRetryAt)}` : ''}</div> : null}
                        </td>
                      </tr>
                    ))
                  )}
                </tbody>
              </table>
            </CardContent>
          </Card>
          {activity.hasNextPage ? (
            <div className="mt-3 text-center">
              <Button variant="outline" onClick={() => void activity.fetchNextPage()} disabled={activity.isFetchingNextPage}>
                {activity.isFetchingNextPage ? 'Loading…' : 'Show more'}
              </Button>
            </div>
          ) : null}
        </TabsContent>

        <TabsContent value="blocked"><BlockedList /></TabsContent>
        <TabsContent value="notifications"><NotificationsList /></TabsContent>
      </Tabs>

      <EmailDetailSheet id={openId} onClose={() => setOpenId(null)} />
    </AppLayout>
  );
}

export default EmailActivityPage;

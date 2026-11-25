import { useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import {
  useCreateWebhook,
  useDeleteWebhook,
  useRetryWebhookDelivery,
  useRotateWebhookSecret,
  useTestWebhook,
  useUpdateWebhook,
  useWebhookDeliveries,
  useWebhooks,
  type WebhookDeliveryStatus,
  type WebhookEndpoint,
  type WebhookEvent,
  type WebhookWithSecret,
} from '@/hooks/use-webhooks';
import { getApiErrorMessage } from '@/lib/api-error';

/**
 * Webhooks (B6.2b): the company's own systems are sent chosen events as they happen, as signed HTTPS POSTs, with
 * retries and a delivery log. Each endpoint's signing secret is shown once, when it is made or rotated.
 */

export function formatWhen(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', hour: '2-digit', minute: '2-digit' }) : '—';
}

const DELIVERY_STATUS: Record<WebhookDeliveryStatus, { label: string; variant: 'secondary' | 'outline' | 'destructive' }> = {
  PENDING: { label: 'Waiting', variant: 'outline' },
  SUCCEEDED: { label: 'Delivered', variant: 'secondary' },
  FAILED: { label: 'Retrying', variant: 'outline' },
  DEAD: { label: 'Failed', variant: 'destructive' },
};

function EventPicker({ events, chosen, onChange }: { events: WebhookEvent[]; chosen: string[]; onChange: (next: string[]) => void }) {
  return (
    <fieldset className="space-y-1">
      <legend className="mb-1 text-sm font-medium">Events</legend>
      {events.map((e) => (
        <label key={e.type} className="flex items-start gap-2 text-sm">
          <input type="checkbox" className="mt-1" aria-label={e.type} checked={chosen.includes(e.type)} onChange={(ev) => onChange(ev.target.checked ? [...new Set([...chosen, e.type])] : chosen.filter((x) => x !== e.type))} />
          <span>
            {e.label} <span className="font-mono text-xs text-muted-foreground">{e.type}</span>
          </span>
        </label>
      ))}
    </fieldset>
  );
}

function EndpointDialog({ open, editing, events, onClose, onSecret }: { open: boolean; editing: WebhookEndpoint | null; events: WebhookEvent[]; onClose: () => void; onSecret: (w: WebhookWithSecret) => void }) {
  const create = useCreateWebhook();
  const update = useUpdateWebhook();
  const [url, setUrl] = useState(editing?.url ?? '');
  const [description, setDescription] = useState(editing?.description ?? '');
  const [chosen, setChosen] = useState<string[]>(editing?.events ?? []);
  const pending = create.isPending || update.isPending;
  const save = () => {
    const input = { url: url.trim(), events: chosen, description: description.trim() || undefined };
    if (editing) {
      // An emptied description is sent as "" (cleared), not left out (kept).
      update.mutate({ id: editing.id, ...input, description: description.trim() }, { onSuccess: () => { toast.success('Endpoint saved'); onClose(); }, onError: (e) => toast.error(getApiErrorMessage(e, 'The endpoint could not be saved')) });
    } else {
      create.mutate(input, { onSuccess: (w) => { onClose(); onSecret(w); }, onError: (e) => toast.error(getApiErrorMessage(e, 'The endpoint could not be added')) });
    }
  };
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>{editing ? 'Edit endpoint' : 'Add an endpoint'}</DialogTitle>
          <DialogDescription>A public HTTPS address of your own system. Each event is sent as a signed POST with a JSON body.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="webhook-url">URL</Label>
            <Input id="webhook-url" value={url} onChange={(e) => setUrl(e.target.value)} placeholder="https://erp.example.com/hooks/softdigit" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="webhook-description">Description (optional)</Label>
            <Input id="webhook-description" value={description} maxLength={200} onChange={(e) => setDescription(e.target.value)} />
          </div>
          <EventPicker events={events} chosen={chosen} onChange={setChosen} />
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={onClose}>
            Cancel
          </Button>
          <Button onClick={save} disabled={pending || !url.trim() || !chosen.length}>
            {pending ? 'Saving…' : editing ? 'Save' : 'Add endpoint'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function SecretDialog({ shown, onClose }: { shown: WebhookWithSecret | null; onClose: () => void }) {
  const copy = async () => {
    if (!shown) return;
    try {
      await navigator.clipboard.writeText(shown.secret);
      toast.success('Secret copied');
    } catch {
      toast.error('Could not copy; select the secret and copy it');
    }
  };
  return (
    <Dialog open={Boolean(shown)} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy the signing secret</DialogTitle>
          <DialogDescription>This is the only time it is shown. Your system uses it to check that each request came from us.</DialogDescription>
        </DialogHeader>
        {shown ? (
          <div className="space-y-2 text-xs text-muted-foreground">
            <code className="block break-all rounded-md border border-border bg-muted p-3 font-mono text-xs text-foreground" data-testid="webhook-secret">
              {shown.secret}
            </code>
            <p>
              Each request carries <span className="font-mono">X-Webhook-Timestamp</span> and <span className="font-mono">X-Webhook-Signature: v1=…</span>, the hex HMAC-SHA256 of{' '}
              <span className="font-mono">timestamp.body</span> with this secret. Compare it in constant time and reject old timestamps.
            </p>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={copy}>
            Copy secret
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

function DeliveryLog({ endpoint }: { endpoint: WebhookEndpoint }) {
  const deliveries = useWebhookDeliveries(endpoint.id);
  const retry = useRetryWebhookDelivery();
  const rows = deliveries.data ?? [];
  if (deliveries.isLoading) return <p className="text-sm text-muted-foreground">Loading…</p>;
  if (deliveries.error) return <p role="alert" className="text-sm text-destructive">{getApiErrorMessage(deliveries.error, 'Could not load the deliveries')}</p>;
  if (!rows.length) return <p className="text-sm text-muted-foreground">Nothing sent yet.</p>;
  return (
    <div className="overflow-x-auto">
      <table className="w-full min-w-[40rem] text-xs" data-testid={`deliveries-${endpoint.id}`}>
        <thead className="border-b border-border text-left text-muted-foreground">
          <tr>
            <th className="px-2 py-1.5 font-medium">When</th>
            <th className="px-2 py-1.5 font-medium">Event</th>
            <th className="px-2 py-1.5 font-medium">Status</th>
            <th className="px-2 py-1.5 font-medium">Attempts</th>
            <th className="px-2 py-1.5 font-medium">Last answer</th>
            <th className="px-2 py-1.5" />
          </tr>
        </thead>
        <tbody>
          {rows.map((d) => (
            <tr key={d.id} className="border-b border-border/60 last:border-0 align-top">
              <td className="px-2 py-1.5">{formatWhen(d.createdAt)}</td>
              <td className="px-2 py-1.5 font-mono">{d.eventType}</td>
              <td className="px-2 py-1.5">
                <Badge variant={DELIVERY_STATUS[d.status].variant}>{DELIVERY_STATUS[d.status].label}</Badge>
                {d.nextAttemptAt && d.status === 'FAILED' ? <span className="block text-muted-foreground">next {formatWhen(d.nextAttemptAt)}</span> : null}
              </td>
              <td className="px-2 py-1.5">{d.attempts}</td>
              <td className="px-2 py-1.5">
                {d.lastStatusCode ? `HTTP ${d.lastStatusCode}` : ''}
                {d.durationMs !== null ? <span className="text-muted-foreground"> · {d.durationMs} ms</span> : null}
                {d.lastError ? <span className="block max-w-xs text-muted-foreground">{d.lastError}</span> : null}
              </td>
              <td className="px-2 py-1.5 text-right">
                {d.status === 'FAILED' || d.status === 'DEAD' ? (
                  <Button size="sm" variant="outline" disabled={retry.isPending} onClick={() => retry.mutate(d.id, { onSuccess: () => toast.success('It will be sent again shortly'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not send it again')) })}>
                    Send again
                  </Button>
                ) : null}
              </td>
            </tr>
          ))}
        </tbody>
      </table>
    </div>
  );
}

function EndpointCard({ endpoint, events, onEdit, onSecret }: { endpoint: WebhookEndpoint; events: WebhookEvent[]; onEdit: () => void; onSecret: (w: WebhookWithSecret) => void }) {
  const update = useUpdateWebhook();
  const rotate = useRotateWebhookSecret();
  const remove = useDeleteWebhook();
  const test = useTestWebhook();
  const [showLog, setShowLog] = useState(false);
  const label = (type: string) => events.find((e) => e.type === type)?.label ?? type;
  return (
    <Card data-testid={`endpoint-${endpoint.id}`}>
      <CardHeader className="flex flex-row items-start justify-between gap-3 space-y-0">
        <div className="min-w-0">
          <CardTitle className="break-all font-mono text-sm">{endpoint.url}</CardTitle>
          <p className="mt-1 text-xs text-muted-foreground">
            {endpoint.description ? `${endpoint.description} · ` : ''}secret {endpoint.secretHint}… · added by {endpoint.createdBy.name}
          </p>
        </div>
        <Badge variant={endpoint.isActive ? 'secondary' : 'destructive'}>{endpoint.isActive ? 'On' : 'Off'}</Badge>
      </CardHeader>
      <CardContent className="space-y-3">
        {endpoint.disabledReason ? <p className="text-sm text-destructive">{endpoint.disabledReason}</p> : null}
        <div className="flex flex-wrap gap-1">
          {endpoint.events.map((e) => (
            <span key={e} title={e} className="rounded bg-muted px-1.5 py-0.5 text-[11px]">
              {label(e)}
            </span>
          ))}
        </div>
        <p className="text-xs text-muted-foreground">
          Last delivered {formatWhen(endpoint.lastSuccessAt)} · last failure {formatWhen(endpoint.lastFailureAt)}
          {endpoint.consecutiveFailures ? ` · ${endpoint.consecutiveFailures} failed in a row` : ''}
        </p>
        <div className="flex flex-wrap gap-2">
          <Button size="sm" variant="outline" disabled={test.isPending} onClick={() => test.mutate(endpoint.id, { onSuccess: (d) => (d.status === 'SUCCEEDED' ? toast.success(`Test delivered (HTTP ${d.lastStatusCode})`) : toast.error(d.lastError ?? 'The test was not delivered')), onError: (e) => toast.error(getApiErrorMessage(e, 'The test could not be sent')) })}>
            {test.isPending ? 'Sending…' : 'Send test'}
          </Button>
          <Button size="sm" variant="outline" onClick={() => setShowLog((v) => !v)} aria-expanded={showLog}>
            {showLog ? 'Hide deliveries' : 'Deliveries'}
          </Button>
          <Button size="sm" variant="outline" onClick={onEdit}>
            Edit
          </Button>
          <Button size="sm" variant="outline" disabled={update.isPending} onClick={() => update.mutate({ id: endpoint.id, isActive: !endpoint.isActive }, { onError: (e) => toast.error(getApiErrorMessage(e, 'Could not change it')) })}>
            {endpoint.isActive ? 'Switch off' : 'Switch on'}
          </Button>
          <Button size="sm" variant="outline" disabled={rotate.isPending} onClick={() => window.confirm('Make a new signing secret? The current one stops working at once.') && rotate.mutate(endpoint.id, { onSuccess: onSecret, onError: (e) => toast.error(getApiErrorMessage(e, 'Could not rotate the secret')) })}>
            New secret
          </Button>
          <Button size="sm" variant="ghost" disabled={remove.isPending} onClick={() => window.confirm(`Remove ${endpoint.url} and its delivery log?`) && remove.mutate(endpoint.id, { onSuccess: () => toast.success('Endpoint removed'), onError: (e) => toast.error(getApiErrorMessage(e, 'Could not remove it')) })}>
            Remove
          </Button>
        </div>
        {showLog ? <DeliveryLog endpoint={endpoint} /> : null}
      </CardContent>
    </Card>
  );
}

export function WebhooksPage() {
  const list = useWebhooks();
  const [dialog, setDialog] = useState<{ open: boolean; editing: WebhookEndpoint | null }>({ open: false, editing: null });
  const [secret, setSecret] = useState<WebhookWithSecret | null>(null);
  const endpoints = list.data?.endpoints ?? [];
  const atLimit = Boolean(list.data && endpoints.length >= list.data.limit);
  return (
    <div className="space-y-6">
      <PageHeader title="Webhooks" description="Your own systems are sent chosen events as they happen, as signed HTTPS requests, retried for a day if they fail.">
        <Button onClick={() => setDialog({ open: true, editing: null })} disabled={!list.data || atLimit} title={atLimit ? `At most ${list.data?.limit} endpoints` : undefined}>
          Add endpoint
        </Button>
      </PageHeader>
      {list.isLoading ? (
        <p className="text-sm text-muted-foreground">Loading…</p>
      ) : list.error ? (
        <p role="alert" className="text-sm text-destructive">
          {getApiErrorMessage(list.error, 'Could not load the webhooks')}
        </p>
      ) : !endpoints.length ? (
        <p className="text-sm text-muted-foreground">No endpoints yet.</p>
      ) : (
        endpoints.map((e) => <EndpointCard key={e.id} endpoint={e} events={list.data!.events} onEdit={() => setDialog({ open: true, editing: e })} onSecret={setSecret} />)
      )}
      {dialog.open ? <EndpointDialog open editing={dialog.editing} events={list.data?.events ?? []} onClose={() => setDialog({ open: false, editing: null })} onSecret={setSecret} /> : null}
      <SecretDialog shown={secret} onClose={() => setSecret(null)} />
    </div>
  );
}

export default WebhooksPage;

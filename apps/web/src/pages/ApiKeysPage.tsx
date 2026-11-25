import { useMemo, useState } from 'react';
import { toast } from 'sonner';
import { PageHeader } from '@/components/shared/page-header';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { useApiKeys, useCreateApiKey, useRevokeApiKey, type ApiKey, type CreatedApiKey } from '@/hooks/use-api-keys';
import { getApiErrorMessage } from '@/lib/api-error';
import { PERMISSION_TITLES } from '@/lib/system-roles';

/**
 * API keys (B6.2a): keys for the company's own systems to call the API. A key acts as the person who made it, with only
 * the permissions chosen for it (and only while that person may still do them). The key is shown once, when made.
 */

const EXPIRIES = [
  { value: '30', label: '30 days' },
  { value: '90', label: '90 days' },
  { value: '365', label: '1 year' },
  { value: 'never', label: 'No expiry (until revoked)' },
];

/** "product:read" -> "product"; the group a permission is shown under. */
const groupOf = (permission: string) => permission.split(':')[0].replace(/_/g, ' ');

export function formatWhen(iso: string | null): string {
  return iso ? new Date(iso).toLocaleString('en-IN', { day: 'numeric', month: 'short', year: 'numeric', hour: '2-digit', minute: '2-digit' }) : 'Never';
}

/** The expiry date for a choice, from now. */
export function expiryFor(choice: string, now = new Date()): string | undefined {
  if (choice === 'never') return undefined;
  return new Date(now.getTime() + Number(choice) * 86_400_000).toISOString();
}

const STATUS: Record<ApiKey['status'], { label: string; variant: 'secondary' | 'outline' | 'destructive' }> = {
  ACTIVE: { label: 'Active', variant: 'secondary' },
  EXPIRED: { label: 'Expired', variant: 'outline' },
  REVOKED: { label: 'Revoked', variant: 'destructive' },
};

function CreateKeyDialog({ open, onClose, grantable, onCreated }: { open: boolean; onClose: () => void; grantable: string[]; onCreated: (key: CreatedApiKey) => void }) {
  const create = useCreateApiKey();
  const [name, setName] = useState('');
  const [chosen, setChosen] = useState<string[]>([]);
  const [expiry, setExpiry] = useState('90');
  const groups = useMemo(() => {
    const map = new Map<string, string[]>();
    for (const p of grantable) map.set(groupOf(p), [...(map.get(groupOf(p)) ?? []), p]);
    return [...map.entries()];
  }, [grantable]);
  const reset = () => {
    setName('');
    setChosen([]);
    setExpiry('90');
  };
  const close = () => {
    reset();
    onClose();
  };
  const toggle = (p: string, on: boolean) => setChosen((cur) => (on ? [...new Set([...cur, p])] : cur.filter((x) => x !== p)));
  const save = () =>
    create.mutate(
      { name: name.trim(), permissions: chosen, ...(expiryFor(expiry) ? { expiresAt: expiryFor(expiry) } : {}) },
      {
        onSuccess: (key) => {
          reset();
          onCreated(key);
        },
        onError: (e) => toast.error(getApiErrorMessage(e, 'The key could not be created')),
      },
    );
  return (
    <Dialog open={open} onOpenChange={(next) => (next ? undefined : close())}>
      <DialogContent className="max-h-[90vh] max-w-lg overflow-y-auto">
        <DialogHeader>
          <DialogTitle>Create an API key</DialogTitle>
          <DialogDescription>The key acts as you, with only the permissions you choose here. If your own access is narrowed or removed, the key's is too.</DialogDescription>
        </DialogHeader>
        <div className="space-y-4">
          <div className="space-y-1.5">
            <Label htmlFor="api-key-name">Name</Label>
            <Input id="api-key-name" value={name} maxLength={80} onChange={(e) => setName(e.target.value)} placeholder="Warehouse scanner sync" />
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="api-key-expiry">Expires</Label>
            <select id="api-key-expiry" className="h-9 w-full rounded-md border border-input bg-background px-3 text-sm" value={expiry} onChange={(e) => setExpiry(e.target.value)}>
              {EXPIRIES.map((x) => (
                <option key={x.value} value={x.value}>
                  {x.label}
                </option>
              ))}
            </select>
          </div>
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Permissions</legend>
            {!grantable.length ? (
              <p className="text-sm text-muted-foreground">You hold no permissions a key can be given.</p>
            ) : (
              groups.map(([group, perms]) => (
                <div key={group} className="rounded-md border border-border p-2">
                  <p className="mb-1 text-xs font-medium capitalize text-muted-foreground">{group}</p>
                  {perms.map((p) => (
                    <label key={p} className="flex items-start gap-2 py-0.5 text-sm">
                      <input type="checkbox" className="mt-1" checked={chosen.includes(p)} onChange={(e) => toggle(p, e.target.checked)} aria-label={p} />
                      <span>
                        <span className="font-mono text-xs">{p}</span>
                        {PERMISSION_TITLES[p] ? <span className="block text-xs text-muted-foreground">{PERMISSION_TITLES[p]}</span> : null}
                      </span>
                    </label>
                  ))}
                </div>
              ))
            )}
          </fieldset>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={close}>
            Cancel
          </Button>
          <Button onClick={save} disabled={create.isPending || !name.trim() || !chosen.length}>
            {create.isPending ? 'Creating…' : 'Create key'}
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

/** The key just made, shown this once with a copy button. */
function NewKeyDialog({ created, onClose }: { created: CreatedApiKey | null; onClose: () => void }) {
  const copy = async () => {
    if (!created) return;
    try {
      await navigator.clipboard.writeText(created.key);
      toast.success('Key copied');
    } catch {
      toast.error('Could not copy; select the key and copy it');
    }
  };
  return (
    <Dialog open={Boolean(created)} onOpenChange={(next) => (next ? undefined : onClose())}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Copy your new key</DialogTitle>
          <DialogDescription>This is the only time the key is shown. Store it somewhere safe; if it is lost, revoke it and create another.</DialogDescription>
        </DialogHeader>
        {created ? (
          <div className="space-y-2">
            <code className="block break-all rounded-md border border-border bg-muted p-3 font-mono text-xs" data-testid="new-api-key">
              {created.key}
            </code>
            <p className="text-xs text-muted-foreground">
              Send it as <span className="font-mono">X-Api-Key: {created.prefix}…</span> or <span className="font-mono">Authorization: Bearer {created.prefix}…</span>
            </p>
          </div>
        ) : null}
        <DialogFooter>
          <Button variant="outline" onClick={copy}>
            Copy key
          </Button>
          <Button onClick={onClose}>Done</Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

export function ApiKeysPage() {
  const list = useApiKeys();
  const revoke = useRevokeApiKey();
  const [creating, setCreating] = useState(false);
  const [created, setCreated] = useState<CreatedApiKey | null>(null);
  const keys = list.data?.keys ?? [];
  const active = keys.filter((k) => k.status === 'ACTIVE').length;
  const atLimit = Boolean(list.data && active >= list.data.limit);

  const onRevoke = (k: ApiKey) => {
    if (!window.confirm(`Revoke "${k.name}" (${k.prefix}…)? Anything using it stops working at once.`)) return;
    revoke.mutate(k.id, { onSuccess: () => toast.success(`Key ${k.name} revoked`), onError: (e) => toast.error(getApiErrorMessage(e, 'The key could not be revoked')) });
  };

  return (
    <div className="space-y-6">
      <PageHeader title="API keys" description="Keys for your own systems to call the API. Each acts as the person who made it, limited to the permissions chosen for it.">
        <Button onClick={() => setCreating(true)} disabled={!list.data || atLimit} title={atLimit ? `At most ${list.data?.limit} active keys; revoke one first` : undefined}>
          Create key
        </Button>
      </PageHeader>

      {list.data?.denied.length ? (
        <p className="text-xs text-muted-foreground" data-testid="api-key-denied">
          A key can never manage people, roles, security, billing, API keys or onboarding, or read the audit log. Keys cannot call personal pages such as a profile or sessions.
        </p>
      ) : null}

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Keys {list.data ? <span className="font-normal text-muted-foreground">({active} active of {list.data.limit})</span> : null}</CardTitle>
        </CardHeader>
        <CardContent>
          {list.isLoading ? (
            <p className="text-sm text-muted-foreground">Loading…</p>
          ) : list.error ? (
            <p role="alert" className="text-sm text-destructive">
              {getApiErrorMessage(list.error, 'Could not load the API keys')}
            </p>
          ) : !keys.length ? (
            <p className="text-sm text-muted-foreground">No API keys yet.</p>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full min-w-[48rem] text-sm" data-testid="api-keys">
                <thead className="border-b border-border text-left text-xs text-muted-foreground">
                  <tr>
                    <th className="px-2 py-2 font-medium">Key</th>
                    <th className="px-2 py-2 font-medium">Permissions</th>
                    <th className="px-2 py-2 font-medium">Made by</th>
                    <th className="px-2 py-2 font-medium">Expires</th>
                    <th className="px-2 py-2 font-medium">Last used</th>
                    <th className="px-2 py-2 font-medium">Status</th>
                    <th className="px-2 py-2" />
                  </tr>
                </thead>
                <tbody>
                  {keys.map((k) => (
                    <tr key={k.id} className="border-b border-border/60 last:border-0 align-top">
                      <td className="px-2 py-2">
                        <span className="font-medium">{k.name}</span>
                        <span className="block font-mono text-xs text-muted-foreground">{k.prefix}…</span>
                      </td>
                      <td className="px-2 py-2">
                        <div className="flex max-w-xs flex-wrap gap-1">
                          {k.permissions.map((p) => (
                            <span key={p} className="rounded bg-muted px-1.5 py-0.5 font-mono text-[11px]">
                              {p}
                            </span>
                          ))}
                        </div>
                      </td>
                      <td className="px-2 py-2 text-xs">
                        {k.createdBy.name}
                        <span className="block text-muted-foreground">{formatWhen(k.createdAt)}</span>
                      </td>
                      <td className="px-2 py-2 text-xs">{k.expiresAt ? formatWhen(k.expiresAt) : 'No expiry'}</td>
                      <td className="px-2 py-2 text-xs">
                        {formatWhen(k.lastUsedAt)}
                        {k.lastUsedIp ? <span className="block text-muted-foreground">{k.lastUsedIp}</span> : null}
                      </td>
                      <td className="px-2 py-2">
                        <Badge variant={STATUS[k.status].variant}>{STATUS[k.status].label}</Badge>
                        {k.revokedBy ? <span className="block text-xs text-muted-foreground">by {k.revokedBy.name}</span> : null}
                      </td>
                      <td className="px-2 py-2 text-right">
                        {k.status !== 'REVOKED' ? (
                          <Button size="sm" variant="outline" disabled={revoke.isPending} onClick={() => onRevoke(k)} aria-label={`Revoke ${k.name}`}>
                            Revoke
                          </Button>
                        ) : null}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </CardContent>
      </Card>

      <CreateKeyDialog
        open={creating}
        grantable={list.data?.grantable ?? []}
        onClose={() => setCreating(false)}
        onCreated={(key) => {
          setCreating(false);
          setCreated(key);
        }}
      />
      <NewKeyDialog created={created} onClose={() => setCreated(null)} />
    </div>
  );
}

export default ApiKeysPage;

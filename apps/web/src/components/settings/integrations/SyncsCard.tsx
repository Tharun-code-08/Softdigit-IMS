import { useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { toast } from 'sonner';
import { integrationKeys, integrationsApi, SYNC_ENTITIES, type Connection, type Sync, type SyncEntity } from '@/api/integrations';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Dialog, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Loader2, PlayCircle, Plus, RefreshCw, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Switch } from '@/components/ui/switch';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatWhen } from './integration-format';

type Draft = { name: string; connection: string; entity: SyncEntity | ''; intervalMinutes: string; startFrom: 'now' | 'all'; shopId: string; locationId: string; path: string };
const EMPTY: Draft = { name: '', connection: '', entity: '', intervalMinutes: '15', startFrom: 'now', shopId: '', locationId: '', path: '' };

/** The body PUT /integrations/syncs/:name takes for the draft: options only where the entity takes them. */
export function syncBody(d: Draft, kind: Connection['kind']): Record<string, unknown> {
  const entity = d.entity || SYNC_ENTITIES[kind][0].value;
  return {
    connection: d.connection,
    entity,
    intervalMinutes: Number(d.intervalMinutes),
    startFrom: d.startFrom,
    ...(kind === 'REST' && d.path.trim() ? { path: d.path.trim() } : {}),
    // A Shopify stock sync names its location; a WooCommerce store keeps one count per product.
    ...(entity === 'stock' ? { options: kind === 'SHOPIFY' ? { shopId: d.shopId, locationId: d.locationId } : { shopId: d.shopId } } : {}),
    ...(entity === 'order' ? { options: { shopId: d.shopId } } : {}),
  };
}

function AddSyncDialog({ open, onOpenChange, connections }: { open: boolean; onOpenChange: (open: boolean) => void; connections: Connection[] }) {
  const queryClient = useQueryClient();
  const [draft, setDraft] = useState<Draft>(EMPTY);
  const set = (patch: Partial<Draft>) => setDraft((d) => ({ ...d, ...patch }));
  const connection = connections.find((c) => c.name === draft.connection);
  const kind = connection?.kind ?? 'REST';
  const entities = SYNC_ENTITIES[kind];
  const entity = draft.entity || entities[0].value;
  const shops = useShops();
  const locations = useQuery({
    queryKey: integrationKeys.locations(draft.connection),
    queryFn: () => integrationsApi.locations(draft.connection),
    enabled: open && kind === 'SHOPIFY' && entity === 'stock' && Boolean(draft.connection),
    retry: false,
  });
  const create = useMutation({
    mutationFn: () => integrationsApi.createSync(draft.name.trim(), syncBody(draft, kind)),
    onSuccess: () => {
      toast.success(`Sync ${draft.name} created`);
      setDraft(EMPTY);
      onOpenChange(false);
      void queryClient.invalidateQueries({ queryKey: integrationKeys.syncs });
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The sync could not be created')),
  });
  const needsShop = entity === 'stock' || entity === 'order';
  const needsLocation = entity === 'stock' && kind === 'SHOPIFY';
  const ready = draft.name.trim() && connection && Number(draft.intervalMinutes) >= 5 && (!needsShop || draft.shopId) && (!needsLocation || draft.locationId);
  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-lg">
        <DialogHeader>
          <DialogTitle>Add a sync</DialogTitle>
          <DialogDescription>Runs on a schedule; each change goes once, and every run is in the history below.</DialogDescription>
        </DialogHeader>
        <div className="space-y-3">
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sync-name">Name</Label>
              <Input id="sync-name" value={draft.name} onChange={(e) => set({ name: e.target.value })} placeholder="shop-stock" />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-connection">Connection</Label>
              <Select value={draft.connection} onValueChange={(name) => set({ connection: name, entity: '', locationId: '' })}>
                <SelectTrigger id="sync-connection">
                  <SelectValue placeholder="Choose" />
                </SelectTrigger>
                <SelectContent>
                  {connections.map((c) => (
                    <SelectItem key={c.id} value={c.name}>
                      {c.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          </div>
          <div className="space-y-1.5">
            <Label htmlFor="sync-entity">Sends</Label>
            <Select value={entity} onValueChange={(v) => set({ entity: v as SyncEntity, locationId: '' })}>
              <SelectTrigger id="sync-entity">
                <SelectValue />
              </SelectTrigger>
              <SelectContent>
                {entities.map((e) => (
                  <SelectItem key={e.value} value={e.value}>
                    {e.label}
                  </SelectItem>
                ))}
              </SelectContent>
            </Select>
          </div>
          {needsShop && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-shop">{entity === 'stock' ? 'Stock of shop' : 'Sales orders in shop'}</Label>
              <Select value={draft.shopId} onValueChange={(shopId) => set({ shopId })}>
                <SelectTrigger id="sync-shop">
                  <SelectValue placeholder="Choose a shop" />
                </SelectTrigger>
                <SelectContent>
                  {(shops.data ?? []).map((s) => (
                    <SelectItem key={s.id} value={s.id}>
                      {s.shopName}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {needsLocation && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-location">At Shopify location</Label>
              <Select value={draft.locationId} onValueChange={(locationId) => set({ locationId })}>
                <SelectTrigger id="sync-location">
                  <SelectValue placeholder={locations.isFetching ? 'Loading locations…' : locations.isError ? 'Could not load locations: test the connection' : 'Choose a location'} />
                </SelectTrigger>
                <SelectContent>
                  {(locations.data ?? []).map((l) => (
                    <SelectItem key={l.id} value={l.id}>
                      {l.name}
                    </SelectItem>
                  ))}
                </SelectContent>
              </Select>
            </div>
          )}
          {kind === 'REST' && (
            <div className="space-y-1.5">
              <Label htmlFor="sync-path">Path (optional)</Label>
              <Input id="sync-path" value={draft.path} onChange={(e) => set({ path: e.target.value })} placeholder="/invoices" />
            </div>
          )}
          <div className="grid grid-cols-2 gap-3">
            <div className="space-y-1.5">
              <Label htmlFor="sync-interval">Every (minutes)</Label>
              <Input id="sync-interval" type="number" min={5} max={1440} value={draft.intervalMinutes} onChange={(e) => set({ intervalMinutes: e.target.value })} />
            </div>
            <div className="space-y-1.5">
              <Label htmlFor="sync-start">First run sends</Label>
              <Select value={draft.startFrom} onValueChange={(v) => set({ startFrom: v as Draft['startFrom'] })}>
                <SelectTrigger id="sync-start">
                  <SelectValue />
                </SelectTrigger>
                <SelectContent>
                  <SelectItem value="now">Changes from now on</SelectItem>
                  <SelectItem value="all">Every record first</SelectItem>
                </SelectContent>
              </Select>
            </div>
          </div>
        </div>
        <DialogFooter>
          <Button variant="outline" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button onClick={() => create.mutate()} disabled={create.isPending || !ready}>
            {create.isPending && <Loader2 className="h-4 w-4 animate-spin" />}
            Add sync
          </Button>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  );
}

const entityLabel = (s: Sync) => Object.values(SYNC_ENTITIES).flat().find((e) => e.value === s.entity)?.label.split(',')[0] ?? s.entity;

/** The company's syncs: what each sends, its schedule, and its last run. */
export function SyncsCard({ canChange, connections }: { canChange: boolean; connections: Connection[] }) {
  const queryClient = useQueryClient();
  const [adding, setAdding] = useState(false);
  const syncs = useQuery({ queryKey: integrationKeys.syncs, queryFn: integrationsApi.syncs });
  const refresh = () => void queryClient.invalidateQueries({ queryKey: integrationKeys.syncs });
  const act = useMutation({
    mutationFn: async ({ sync, action }: { sync: Sync; action: 'run' | 'enable' | 'disable' | 'reset' | 'delete' }) => {
      if (action === 'run') return integrationsApi.runSync(sync.name);
      if (action === 'reset') return integrationsApi.resetSync(sync.name, 'all');
      if (action === 'delete') return integrationsApi.deleteSync(sync.name);
      return integrationsApi.updateSync(sync.name, { enabled: action === 'enable' });
    },
    onSuccess: (_r, { sync, action }) => {
      const said = { run: 'runs within a minute', enable: 'is on', disable: 'is off', reset: 'sends every record on its next run', delete: 'deleted' }[action];
      toast.success(`${sync.name} ${said}`);
      refresh();
    },
    onError: (err) => toast.error(getApiErrorMessage(err, 'The sync could not be changed')),
  });
  const rows = syncs.data ?? [];
  return (
    <Card>
      <CardHeader className="flex flex-row items-center justify-between space-y-0">
        <CardTitle className="flex items-center gap-2 text-base">
          <RefreshCw className="h-4 w-4" />
          Syncs
        </CardTitle>
        {canChange && (
          <Button size="sm" variant="outline" disabled={!connections.length} onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />
            Add sync
          </Button>
        )}
      </CardHeader>
      <CardContent>
        {rows.length === 0 ? (
          <p className="text-sm text-muted-foreground">No syncs yet. A sync sends changes to a connection on a schedule, or brings Shopify orders in.</p>
        ) : (
          <Table>
            <TableHeader>
              <TableRow>
                <TableHead>Name</TableHead>
                <TableHead>Sends</TableHead>
                <TableHead>On</TableHead>
                <TableHead>Last run</TableHead>
                <TableHead className="text-right">Actions</TableHead>
              </TableRow>
            </TableHeader>
            <TableBody>
              {rows.map((s) => (
                <TableRow key={s.id}>
                  <TableCell>
                    <div className="font-medium">{s.name}</div>
                    <div className="text-xs text-muted-foreground">
                      to {s.connection}, every {s.intervalMinutes} min
                    </div>
                  </TableCell>
                  <TableCell>
                    <Badge variant="outline">{entityLabel(s)}</Badge>
                  </TableCell>
                  <TableCell>
                    <Switch
                      checked={s.enabled}
                      disabled={!canChange || act.isPending}
                      aria-label={`${s.enabled ? 'Turn off' : 'Turn on'} ${s.name}`}
                      onCheckedChange={(on) => act.mutate({ sync: s, action: on ? 'enable' : 'disable' })}
                    />
                  </TableCell>
                  <TableCell className="max-w-[18rem] text-sm">
                    {s.lastRunAt ? (
                      <span title={s.lastDetail ?? ''}>
                        {formatWhen(s.lastRunAt)} · {s.lastDetail}
                      </span>
                    ) : (
                      <span className="text-muted-foreground">Not run yet</span>
                    )}
                  </TableCell>
                  <TableCell className="text-right">
                    {canChange && (
                      <div className="flex justify-end gap-1.5">
                        <Button size="sm" variant="outline" disabled={!s.enabled || act.isPending} onClick={() => act.mutate({ sync: s, action: 'run' })}>
                          <PlayCircle className="h-4 w-4" />
                          Run now
                        </Button>
                        {s.entity !== 'order' && (
                          <Button
                            size="sm"
                            variant="ghost"
                            disabled={act.isPending}
                            onClick={() => {
                              if (window.confirm(`Send every record again on ${s.name}'s next run?`)) act.mutate({ sync: s, action: 'reset' });
                            }}
                          >
                            Resend all
                          </Button>
                        )}
                        <Button
                          size="sm"
                          variant="ghost"
                          aria-label={`Delete ${s.name}`}
                          disabled={act.isPending}
                          onClick={() => {
                            if (window.confirm(`Delete the sync ${s.name}?`)) act.mutate({ sync: s, action: 'delete' });
                          }}
                        >
                          <Trash2 className="h-4 w-4" />
                        </Button>
                      </div>
                    )}
                  </TableCell>
                </TableRow>
              ))}
            </TableBody>
          </Table>
        )}
      </CardContent>
      <AddSyncDialog open={adding} onOpenChange={setAdding} connections={connections} />
    </Card>
  );
}

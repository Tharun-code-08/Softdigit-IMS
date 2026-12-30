import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { apiError, usePublishConfig, useSetModule, useTenantConfig, type ModuleState } from '@/api/onboarding';
import { useShops } from '@/hooks/use-shops';
import { ConfirmDialog, LoadingSkeleton } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from '@/components/ui/card';
import { Lock, Plus, Store } from '@/components/ui/icons';
import { Switch } from '@/components/ui/switch';
import { getApiErrorMessage } from '@/lib/api-error';

/** Modules grouped by the app they belong to (apps plan S8), in launcher order. */
const APP_GROUPS: [string, string][] = [
  ['inventory', 'Inventory'],
  ['crm', 'CRM'],
  ['accounting', 'Accounting'],
  ['compliance', 'Compliance'],
  ['hr', 'HR'],
  ['admin', 'Admin'],
  ['shared', 'Across apps'],
];

/**
 * Step 2: stores and warehouses (managed on their own pages), module choices
 * kept as drafts, and an explicit publish. Nothing here is live until published.
 */
export function ConfigurationStep({ canManage }: { canManage: boolean }) {
  const shops = useShops();
  const config = useTenantConfig();
  const setModule = useSetModule();
  const publish = usePublishConfig();
  const [confirming, setConfirming] = useState(false);

  const sections = useMemo(() => {
    const known = new Set(APP_GROUPS.map(([id]) => id));
    const toggleable = (config.data?.modules ?? []).filter((m) => !m.alwaysEnabled);
    return APP_GROUPS.map(([id, title]): [string, string, ModuleState[]] => [id, title, toggleable.filter((m) => (m.app && known.has(m.app) ? m.app : 'shared') === id)]).filter(([, , mods]) => mods.length > 0);
  }, [config.data]);

  // Dependencies arrive as module keys: show their names.
  const moduleLabel = useMemo(() => new Map((config.data?.modules ?? []).map((m) => [m.key, m.label])), [config.data]);

  const toggle = async (m: ModuleState, enabled: boolean) => {
    try {
      await setModule.mutateAsync({ key: m.key, enabled, revision: m.draft?.revision });
    } catch (err) {
      const e = apiError(err);
      toast.error(e.code === 'CONFIG_DRAFT_REVISION_CONFLICT' ? 'Someone else changed this module; the list has been refreshed.' : getApiErrorMessage(err, 'Could not change the module'));
      config.refetch();
    }
  };

  const doPublish = async () => {
    if (!config.data) return;
    try {
      const result = await publish.mutateAsync({ expectedBaseVersion: config.data.activeVersion, note: 'Published from onboarding' });
      toast.success(`Configuration version ${result.version} is live`);
      setConfirming(false);
    } catch (err) {
      toast.error(getApiErrorMessage(err, 'Could not publish'));
      config.refetch();
    }
  };

  const activeShops = (shops.data ?? []).filter((s) => s.isActive);

  return (
    <div className="space-y-6">
      <Card>
        <CardHeader>
          <CardTitle className="flex items-center gap-2 text-base">
            <Store className="h-4 w-4" /> Stores and warehouses
          </CardTitle>
          <CardDescription>You need at least one active store or warehouse. Storage locations (bins, racks) live inside a store.</CardDescription>
        </CardHeader>
        <CardContent className="space-y-3">
          {shops.isLoading ? (
            <LoadingSkeleton rows={2} />
          ) : activeShops.length === 0 ? (
            <p className="text-sm text-muted-foreground">No active store yet.</p>
          ) : (
            <ul className="divide-y rounded-md border">
              {activeShops.map((s) => (
                <li key={s.id} className="flex items-center justify-between px-3 py-2 text-sm">
                  <span>
                    <span className="font-medium">{s.shopName}</span> <span className="text-muted-foreground">({s.shopNumber})</span>
                  </span>
                </li>
              ))}
            </ul>
          )}
          {canManage && (
            <div className="flex flex-wrap gap-2">
              <Button asChild variant="outline" size="sm">
                <Link to="/plants/new">
                  <Plus /> Add store or warehouse
                </Link>
              </Button>
              <Button asChild variant="outline" size="sm">
                <Link to="/storage-locations/new">
                  <Plus /> Add storage location
                </Link>
              </Button>
              <Button asChild variant="ghost" size="sm">
                <Link to="/settings">Numbering formats</Link>
              </Button>
            </div>
          )}
        </CardContent>
      </Card>

      <Card>
        <CardHeader>
          <CardTitle className="text-base">Business modules</CardTitle>
          <CardDescription>
            Changes are drafts until you publish them.{' '}
            {config.data && (config.data.activeVersion ? `Live configuration: version ${config.data.activeVersion}.` : 'Nothing has been published yet.')}
          </CardDescription>
        </CardHeader>
        <CardContent className="space-y-5">
          {config.isLoading ? (
            <LoadingSkeleton rows={4} />
          ) : config.error ? (
            <p className="text-sm text-destructive" role="alert">
              {getApiErrorMessage(config.error, 'Could not load the configuration')}
            </p>
          ) : (
            <>
              {sections.map(([section, title, modules]) => (
                <div key={section} className="space-y-2" data-testid={`app-group-${section}`}>
                  <h3 className="text-xs font-semibold uppercase tracking-wide text-muted-foreground">{title}</h3>
                  <ul className="grid gap-2 sm:grid-cols-2">
                    {modules.map((m) => (
                      <li key={m.key} className="flex items-start justify-between gap-3 rounded-md border p-3">
                        <div className="min-w-0">
                          <label htmlFor={`module-${m.key}`} className="text-sm font-medium">
                            {m.label}
                          </label>
                          <p className="text-xs text-muted-foreground">{m.description}</p>
                          <div className="mt-1 flex flex-wrap gap-1">
                            {m.planLocked && (
                              <Badge variant="warning">
                                <Lock className="mr-1 h-3 w-3" /> Needs a higher plan
                              </Badge>
                            )}
                            {m.draftEnabled !== m.liveEnabled && <Badge variant="info">Unpublished</Badge>}
                            {m.dependsOn.length > 0 && <Badge variant="outline">Needs {m.dependsOn.map((key) => moduleLabel.get(key) ?? key).join(', ')}</Badge>}
                          </div>
                        </div>
                        <Switch id={`module-${m.key}`} checked={m.draftEnabled} disabled={!canManage || setModule.isPending} onCheckedChange={(v) => toggle(m, v)} aria-label={`${m.label} enabled`} />
                      </li>
                    ))}
                  </ul>
                </div>
              ))}
              {config.data && config.data.issues.length > 0 && (
                <div role="alert" className="rounded-md border border-destructive/40 bg-destructive/5 p-3 text-sm">
                  <p className="font-medium">Fix these before publishing:</p>
                  <ul className="mt-1 list-disc pl-5">
                    {config.data.issues.map((i) => (
                      <li key={i.path + i.message}>{i.message}</li>
                    ))}
                  </ul>
                </div>
              )}
              {canManage && (
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm text-muted-foreground">{config.data?.hasUnpublishedChanges ? `${config.data.changes.length} change(s) waiting to be published.` : 'Drafts match the live configuration.'}</p>
                  <Button onClick={() => setConfirming(true)} disabled={!config.data || (!config.data.hasUnpublishedChanges && config.data.activeVersion > 0) || config.data.issues.length > 0}>
                    Review and publish
                  </Button>
                </div>
              )}
            </>
          )}
        </CardContent>
      </Card>

      <ConfirmDialog
        open={confirming}
        onOpenChange={setConfirming}
        title="Publish this configuration?"
        description={
          <span className="block space-y-2">
            <span className="block">Everyone in the organisation will see the new module set right away. Earlier versions stay available to roll back to.</span>
            {config.data && config.data.changes.length > 0 && (
              <span className="block max-h-40 overflow-auto rounded border p-2 text-xs">
                {config.data.changes.slice(0, 30).map((c) => (
                  <span key={c.path} className="block">
                    {c.path}: {JSON.stringify(c.before)} → {JSON.stringify(c.after)}
                  </span>
                ))}
              </span>
            )}
          </span>
        }
        confirmLabel="Publish"
        loading={publish.isPending}
        onConfirm={doPublish}
      />
    </div>
  );
}

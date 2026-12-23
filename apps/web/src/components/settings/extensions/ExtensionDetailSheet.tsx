import { useState } from 'react';
import { toast } from 'sonner';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Loader2, RefreshCw, ToggleLeft as Power, Trash2, Upload } from '@/components/ui/icons';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { ConfirmDialog } from '@/components/shared/confirm-dialog';
import { extensionErrorDetails, extensionsApi } from '@/api/extensions';
import { extensionKeys, useExtensionDetail, useExtensionMutation, useUninstallPreview } from '@/hooks/use-extensions';
import { getApiErrorMessage } from '@/lib/api-error';
import { ExtensionAuditHistory } from './ExtensionAuditHistory';
import { CompatibilityTable, ManifestIssueTable, ManifestWarnings } from './ExtensionValidationReport';
import { InstallExtensionDialog } from './InstallExtensionDialog';
import { STATUS_LABEL, STATUS_VARIANT, formatWhen } from './extension-format';
import type { ManifestIssue } from '@/api/extensions';
import { patchIn } from '@/lib/optimistic';

type Props = { extensionId: string | null; onOpenChange: (open: boolean) => void };

function Section({ title, children }: { title: string; children: React.ReactNode }) {
  return (
    <section className="space-y-2">
      <h3 className="text-sm font-semibold">{title}</h3>
      {children}
    </section>
  );
}

/** One extension: status and controls, compatibility, versions, what it registered, and its history. */
export function ExtensionDetailSheet({ extensionId, onOpenChange }: Props) {
  const { data: ext, isLoading, isError } = useExtensionDetail(extensionId);
  const [upgradeOpen, setUpgradeOpen] = useState(false);
  const [uninstallOpen, setUninstallOpen] = useState(false);
  const [rollbackTo, setRollbackTo] = useState<string>('');
  const [refusal, setRefusal] = useState<{ message: string; errors: ManifestIssue[] } | null>(null);
  const preview = useUninstallPreview(uninstallOpen ? extensionId : null);

  const run = useExtensionMutation(async (op: { kind: 'enable' | 'disable' | 'uninstall' } | { kind: 'rollback'; version: string }) => {
    if (!extensionId) return null;
    if (op.kind === 'rollback') return extensionsApi.rollback(extensionId, op.version);
    return extensionsApi[op.kind](extensionId);
  }, (op) => (op.kind === 'enable' || op.kind === 'disable' ? patchIn(extensionKeys.all, (row) => row.extensionId === extensionId, { status: op.kind === 'enable' ? 'ENABLED' : 'DISABLED' }) : []));

  const perform = async (op: Parameters<typeof run.mutateAsync>[0], success: string) => {
    setRefusal(null);
    try {
      await run.mutateAsync(op);
      toast.success(success);
      return true;
    } catch (err) {
      const details = extensionErrorDetails(err);
      if (details) setRefusal({ message: details.message, errors: details.errors });
      else toast.error(getApiErrorMessage(err, 'The operation failed'));
      return false;
    }
  };

  const previousVersions = (ext?.versions ?? []).filter((v) => !v.active);
  const live = ext && ext.status !== 'UNINSTALLED';

  return (
    <Sheet open={Boolean(extensionId)} onOpenChange={onOpenChange}>
      <SheetContent side="right" className="w-full overflow-y-auto sm:max-w-2xl">
        <SheetHeader>
          <SheetTitle className="flex flex-wrap items-center gap-2">
            {ext?.name ?? extensionId}
            {ext && <Badge variant={STATUS_VARIANT[ext.status]}>{STATUS_LABEL[ext.status]}</Badge>}
          </SheetTitle>
          <SheetDescription>{ext?.description ?? ''}</SheetDescription>
        </SheetHeader>

        {isLoading && <p className="mt-6 text-sm text-muted-foreground">Loading…</p>}
        {isError && <p className="mt-6 text-sm text-destructive">Could not load this extension.</p>}

        {ext && (
          <div className="mt-6 space-y-6">
            <dl className="grid grid-cols-2 gap-3 text-sm">
              <div>
                <dt className="text-xs text-muted-foreground">Extension ID</dt>
                <dd className="font-mono text-xs">{ext.extensionId}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Version</dt>
                <dd className="font-medium">{ext.version ?? '—'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Publisher</dt>
                <dd>{ext.publisher}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Required modules</dt>
                <dd>{ext.requiredModules.join(', ') || 'None'}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Installed</dt>
                <dd>{formatWhen(ext.installedAt)}</dd>
              </div>
              <div>
                <dt className="text-xs text-muted-foreground">Last updated</dt>
                <dd>{formatWhen(ext.updatedAt)}</dd>
              </div>
            </dl>

            {live && (
              <div className="flex flex-wrap gap-2">
                {ext.status === 'ENABLED' ? (
                  <Button variant="outline" size="sm" disabled={run.isPending} onClick={() => perform({ kind: 'disable' }, `${ext.name} disabled`)}>
                    <Power className="mr-1 h-4 w-4" aria-hidden />
                    Disable
                  </Button>
                ) : (
                  <Button size="sm" disabled={run.isPending} onClick={() => perform({ kind: 'enable' }, `${ext.name} enabled`)}>
                    {run.isPending ? <Loader2 className="mr-1 h-4 w-4 animate-spin" aria-hidden /> : <Power className="mr-1 h-4 w-4" aria-hidden />}
                    Enable
                  </Button>
                )}
                <Button variant="outline" size="sm" onClick={() => setUpgradeOpen(true)}>
                  <Upload className="mr-1 h-4 w-4" aria-hidden />
                  Upgrade
                </Button>
                <Button variant="outline" size="sm" className="text-destructive" onClick={() => setUninstallOpen(true)}>
                  <Trash2 className="mr-1 h-4 w-4" aria-hidden />
                  Uninstall
                </Button>
              </div>
            )}

            {refusal && (
              <div className="space-y-2">
                <p role="alert" className="text-sm font-medium text-destructive">
                  {refusal.message}
                </p>
                <ManifestIssueTable issues={refusal.errors} />
              </div>
            )}

            <Section title="Compatibility">
              {ext.compatibility ? (
                <>
                  <ManifestIssueTable issues={ext.compatibility.issues} />
                  <ManifestWarnings warnings={ext.compatibility.warnings} />
                  <CompatibilityTable checks={ext.compatibility.checks} />
                </>
              ) : (
                <p className="text-sm text-muted-foreground">No active version.</p>
              )}
            </Section>

            <Section title="Versions">
              <Table aria-label="Installed versions">
                <TableHeader>
                  <TableRow>
                    <TableHead>Version</TableHead>
                    <TableHead>Installed</TableHead>
                    <TableHead>Application</TableHead>
                    <TableHead />
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {ext.versions.map((v) => (
                    <TableRow key={v.id}>
                      <TableCell className="font-medium">{v.version}</TableCell>
                      <TableCell className="text-sm">{formatWhen(v.createdAt)}</TableCell>
                      <TableCell className="text-sm text-muted-foreground">{v.appVersion ?? 'not reported'}</TableCell>
                      <TableCell className="text-right">{v.active && <Badge variant="info">Active</Badge>}</TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {live && previousVersions.length > 0 && (
                <div className="flex items-end gap-2">
                  <div className="w-40">
                    <Select value={rollbackTo} onValueChange={setRollbackTo}>
                      <SelectTrigger aria-label="Version to restore">
                        <SelectValue placeholder="Restore version" />
                      </SelectTrigger>
                      <SelectContent>
                        {previousVersions.map((v) => (
                          <SelectItem key={v.id} value={v.version}>
                            {v.version}
                          </SelectItem>
                        ))}
                      </SelectContent>
                    </Select>
                  </div>
                  <Button
                    variant="outline"
                    size="sm"
                    disabled={!rollbackTo || run.isPending}
                    onClick={async () => {
                      if (await perform({ kind: 'rollback', version: rollbackTo }, `${ext.name} restored to ${rollbackTo}`)) setRollbackTo('');
                    }}
                  >
                    <RefreshCw className="mr-1 h-4 w-4" aria-hidden />
                    Roll back
                  </Button>
                </div>
              )}
            </Section>

            <Section title="Registered">
              {ext.registry.length ? (
                <ul className="flex flex-wrap gap-1.5">
                  {ext.registry.map((entry) => (
                    <li key={`${entry.kind}:${entry.key}`}>
                      <Badge variant="outline" className="font-mono text-[11px]">
                        {entry.kind.toLowerCase()} · {entry.key}
                      </Badge>
                    </li>
                  ))}
                </ul>
              ) : (
                <p className="text-sm text-muted-foreground">Nothing registered (uninstalled).</p>
              )}
              {Object.entries(ext.usage).map(([entity, use]) => (
                <p key={entity} className="text-sm text-muted-foreground">
                  {entity}: {use.records} record(s)
                </p>
              ))}
            </Section>

            <Section title="History">
              <ExtensionAuditHistory extensionId={ext.extensionId} />
            </Section>
          </div>
        )}

        {ext && (
          <InstallExtensionDialog
            open={upgradeOpen}
            onOpenChange={setUpgradeOpen}
            upgradeOf={{ extensionId: ext.extensionId, name: ext.name, version: ext.version }}
          />
        )}
        <ConfirmDialog
          open={uninstallOpen}
          onOpenChange={setUninstallOpen}
          title={`Uninstall ${ext?.name ?? ''}?`}
          variant={preview.data?.safe ? 'destructive' : 'default'}
          confirmLabel={preview.data?.safe ? 'Uninstall' : 'Close'}
          loading={run.isPending}
          description={
            preview.isLoading ? (
              'Checking what depends on it…'
            ) : preview.data?.safe ? (
              `Its menus, screens and permissions are removed. ${preview.data.keeps.versions} version(s) and the history are kept, and it can be installed again.`
            ) : (
              <span className="block space-y-1">
                <span className="block">It cannot be uninstalled yet:</span>
                {(preview.data?.blockers ?? []).map((b) => (
                  <span key={`${b.code}-${b.entity ?? ''}`} className="block">
                    • {b.message}
                  </span>
                ))}
              </span>
            )
          }
          onConfirm={async () => {
            if (!preview.data?.safe) {
              setUninstallOpen(false);
              return;
            }
            if (await perform({ kind: 'uninstall' }, `${ext?.name ?? 'Extension'} uninstalled`)) setUninstallOpen(false);
          }}
        />
      </SheetContent>
    </Sheet>
  );
}

import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { EmptyRow, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { ConfirmDialog } from '@/components/ui/ConfirmDialog';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { errorMessage } from '@/lib/api';
import { configCenterApi, when, type WorkflowVersion, type WorkflowVersions } from '@/lib/ops-api';
import { rowOpenProps } from '@/lib/row-open';

function RollbackDialog({ companyId, graph, target, onDone, onCancel }: { companyId: string; graph: WorkflowVersions; target: WorkflowVersion; onDone: (warnings: string[]) => void; onCancel: () => void }) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  return (
    <ConfirmDialog
      title={`Restore version ${target.version} of ${graph.key}?`}
      confirmLabel={`Publish as version ${graph.latestVersion + 1}`}
      reason={{ required: true, maxLength: 500 }}
      busy={busy}
      error={error}
      onCancel={onCancel}
      onConfirm={async (reason) => {
        if (reason.length < 3) return setError('Give a reason of at least 3 characters.');
        setBusy(true);
        setError(null);
        try {
          const r = await configCenterApi.rollback(companyId, graph.id, { version: target.version, expectedLatest: graph.latestVersion, reason });
          onDone(r.warnings);
        } catch (e) {
          setError(errorMessage(e));
        } finally {
          setBusy(false);
        }
      }}
    >
      <p>
        Version {target.version} ({target.nodes} steps) is checked like any save and published as a new version, so the history keeps version {graph.latestVersion}. New runs use it at once; runs already going keep their version. If someone saved meanwhile, this is refused.
      </p>
    </ConfirmDialog>
  );
}

/** A tenant's workflows with every saved version, and rollback to an earlier one (Control Center release 7). */
export function TenantWorkflowsPage() {
  const { companyId = '' } = useParams();
  const client = useQueryClient();
  const toast = useToast();
  const [selected, setSelected] = useState<string | null>(null);
  const [target, setTarget] = useState<WorkflowVersion | null>(null);
  const list = useQuery({ queryKey: ['tenant-workflows', companyId], queryFn: () => configCenterApi.workflows(companyId), enabled: !!companyId });
  const versions = useQuery({ queryKey: ['tenant-workflow-versions', companyId, selected], queryFn: () => configCenterApi.workflowVersions(companyId, selected!), enabled: !!selected });
  const own = list.data?.filter((w) => !w.isSystem) ?? [];
  const v = versions.data;

  return (
    <div className="space-y-6">
      <PageHeader level={2} title="Workflows" description="The tenant's own workflows. Versions are never changed: a rollback publishes the old version again as a new one." />
      {list.isError && <InlineError error={list.error} onRetry={() => void list.refetch()} />}
      <Table caption="Workflows" head={<><th className={th}>Workflow</th><th className={th}>State</th><th className={thNum}>Version</th><th className={th}><span className="sr-only">Actions</span></th></>}>
        {list.isPending && <EmptyRow cols={4}>Loading…</EmptyRow>}
        {list.data && own.length === 0 && <EmptyRow cols={4}>This tenant has no workflows of its own.</EmptyRow>}
        {own.map((w) => (
          <tr key={w.id} className={w.id === selected ? 'bg-sky-50' : undefined} {...rowOpenProps(() => setSelected(w.id === selected ? null : w.id))}>
            <td className={td}>
              {w.name} <span className="font-mono text-xs text-slate-500">{w.key}</span>
            </td>
            <td className={td}>
              <StatusBadge status={w.enabled ? 'ACTIVE' : 'DISABLED'} label={w.enabled ? 'enabled' : 'disabled'} />
            </td>
            <td className={tdNum}>{w.latestVersion}</td>
            <td className={td}>
              <button type="button" aria-pressed={w.id === selected} className={buttonClass('ghost', 'sm')} onClick={() => setSelected(w.id === selected ? null : w.id)}>
                Versions
              </button>
            </td>
          </tr>
        ))}
      </Table>

      {selected && (
        <Section title={v ? `Versions of ${v.key}` : 'Versions'} description={v && !v.enabled ? 'This workflow is disabled. Enable it before rolling back, since publishing puts it live.' : undefined}>
          {versions.isError ? (
            <InlineError error={versions.error} onRetry={() => void versions.refetch()} />
          ) : (
            <Table caption="Workflow versions" head={<><th className={thNum}>Version</th><th className={th}>Status</th><th className={th}>Saved</th><th className={thNum}>Steps</th><th className={th}><span className="sr-only">Actions</span></th></>}>
              {versions.isPending && <EmptyRow cols={5}>Loading…</EmptyRow>}
              {v?.versions.map((ver) => (
                <tr key={ver.version}>
                  <td className={tdNum}>
                    {ver.version}
                    {ver.version === v.latestVersion && <span className="block text-xs text-slate-500">current</span>}
                  </td>
                  <td className={td}>{ver.status.toLowerCase()}</td>
                  <td className={td}>{when(ver.publishedAt ?? ver.createdAt)}</td>
                  <td className={tdNum}>{ver.nodes}</td>
                  <td className={td}>
                    {ver.version !== v.latestVersion && v.enabled && (
                      <button type="button" className={buttonClass('secondary', 'sm')} onClick={() => setTarget(ver)}>
                        Restore…
                      </button>
                    )}
                  </td>
                </tr>
              ))}
            </Table>
          )}
        </Section>
      )}

      {target && v && (
        <RollbackDialog
          companyId={companyId}
          graph={v}
          target={target}
          onCancel={() => setTarget(null)}
          onDone={(warnings) => {
            setTarget(null);
            toast.show(warnings.length ? `Version restored. ${warnings.length} warning(s): ${warnings[0]}` : 'Version restored.');
            void client.invalidateQueries({ queryKey: ['tenant-workflows', companyId] });
            void client.invalidateQueries({ queryKey: ['tenant-workflow-versions', companyId] });
          }}
        />
      )}
    </div>
  );
}

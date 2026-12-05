import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { EmptyRow, ReasonedAction, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { configCenterApi, when, type FlagInfo } from '@/lib/ops-api';

const onOff = (v: boolean | null) => (v === null ? 'not set' : v ? 'on' : 'off');

/**
 * Feature flags across the platform (Control Center release 7): what each flag does, who owns it, how many tenants
 * have it, the emergency off switch, and a stale-flag report. Per-tenant switches stay on each tenant's Feature flags page.
 */
export function FeatureRegistryPage() {
  const client = useQueryClient();
  const toast = useToast();
  const [target, setTarget] = useState<FlagInfo | null>(null);
  const registry = useQuery({ queryKey: ['feature-registry'], queryFn: configCenterApi.flags });
  const data = registry.data;
  const stale = data?.flags.filter((f) => f.stale.length > 0) ?? [];

  return (
    <div className="space-y-6">
      <PageHeader title="Feature flags" description={data ? `${data.activeCompanies} active tenants. Turn a flag on or off for one tenant from that tenant's Feature flags page.` : 'Every flag the product reads.'} />
      {registry.isError && <InlineError error={registry.error} onRetry={() => void registry.refetch()} />}

      <Section title="All flags" description="Off for everyone overrides every tenant setting at once, takes effect within 10 seconds, and is reversible.">
        <Table
          caption="Feature flags"
          head={
            <>
              <th className={th}>Flag</th>
              <th className={th}>Owner</th>
              <th className={th}>Controlled by</th>
              <th className={th}>Default</th>
              <th className={thNum}>Tenants on</th>
              <th className={th}>Dates</th>
              <th className={th}>
                <span className="sr-only">Actions</span>
              </th>
            </>
          }
        >
          {registry.isPending && <EmptyRow cols={7}>Loading…</EmptyRow>}
          {data?.flags.map((f) => (
            <tr key={f.feature} className={f.killed ? 'bg-red-50' : undefined}>
              <td className={td}>
                <span className="font-mono text-xs">{f.feature}</span> {f.killed && <StatusBadge status="KILLED" tone="danger" label="off for everyone" />}
                <span className="block text-slate-600">{f.description}</span>
                {f.killed && (
                  <span className="block text-xs text-red-800">
                    Since {when(f.killed.at)}: {f.killed.reason}
                  </span>
                )}
              </td>
              <td className={td}>{f.owner}</td>
              <td className={td}>{f.control === 'tenant' ? 'Tenant admins and SoftDigit' : 'SoftDigit only'}</td>
              <td className={td}>
                {onOff(f.defaults.effective)}
                <span className="block text-xs text-slate-500">
                  built in {onOff(f.defaults.builtIn)}, server {onOff(f.defaults.env)}
                </span>
              </td>
              <td className={tdNum}>
                {f.tenantsOn}
                <span className="block text-xs text-slate-500">
                  {f.overridesOn} on, {f.overridesOff} off by override
                </span>
              </td>
              <td className={`${td} text-xs`}>
                {f.kind === 'rollout' ? 'Rollout' : 'Setting'}
                <br />
                Added {f.addedOn ?? 'before records'}
                {f.reviewBy && (
                  <>
                    <br />
                    Review by {f.reviewBy}
                  </>
                )}
              </td>
              <td className={td}>
                <button type="button" className={buttonClass(f.killed ? 'secondary' : 'danger', 'sm')} onClick={() => setTarget(f)}>
                  {f.killed ? 'Restore…' : 'Off for everyone…'}
                </button>
              </td>
            </tr>
          ))}
        </Table>
      </Section>

      <Section title={`Stale flags (${stale.length})`} description={data ? `Checked on ${data.checkedOn}. A rollout flag should be fully on and removed from the code, or have a review date.` : undefined}>
        <Table caption="Stale flags" head={<><th className={th}>Flag</th><th className={th}>Why</th></>}>
          {data && stale.length === 0 && <EmptyRow cols={2}>No stale flags.</EmptyRow>}
          {stale.map((f) => (
            <tr key={f.feature}>
              <td className={td}>
                <span className="font-mono text-xs">{f.feature}</span>
              </td>
              <td className={td}>
                <ul className="list-disc pl-4">
                  {f.stale.map((s) => (
                    <li key={s}>{s}</li>
                  ))}
                </ul>
              </td>
            </tr>
          ))}
        </Table>
      </Section>

      {target && (
        <ReasonedAction
          title={target.killed ? `Restore ${target.feature}?` : `Turn ${target.feature} off for everyone?`}
          confirmLabel={target.killed ? 'Restore' : 'Turn off for everyone'}
          tone={target.killed ? 'default' : 'danger'}
          requireText={target.killed ? undefined : target.feature}
          run={(reason, requestId) => configCenterApi.setKilled(target.feature, { killed: !target.killed, reason, requestId })}
          onDone={(r) => {
            setTarget(null);
            toast.show(r.killed ? `${r.feature} is off for everyone.` : `${r.feature} follows each tenant's setting again.`);
            void client.invalidateQueries({ queryKey: ['feature-registry'] });
          }}
          onCancel={() => setTarget(null)}
        >
          {target.killed ? (
            <p>
              Each tenant goes back to its own setting: default {onOff(target.defaults.effective)}, with {target.overridesOn} tenant(s) on and {target.overridesOff} off by override.
            </p>
          ) : (
            <p>
              {target.tenantsOn} tenant{target.tenantsOn === 1 ? '' : 's'} lose <strong>{target.description.replace(/\.$/, '')}</strong> within 10 seconds. Their own settings are kept and return when you restore it.
            </p>
          )}
        </ReasonedAction>
      )}
    </div>
  );
}

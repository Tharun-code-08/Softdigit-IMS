import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import { EmptyRow, Section, Table, td, tdNum, th, thNum } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { Skeleton } from '@/components/ui/Skeleton';
import { StatTile } from '@/components/ui/StatTile';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { useToast } from '@/components/ui/Toast';
import { bytes, opsApi, STATUS_LABEL, STATUS_TONE, type ComponentStatus, type HealthPoint } from '@/lib/ops-api';
import { Select } from '@/components/ui/Select';
import { formatDateTime, formatTime } from '@/lib/format';
import { rowOpenProps } from '@/lib/row-open';

const DOT: Record<string, string> = { ok: 'bg-emerald-500', degraded: 'bg-amber-400', down: 'bg-red-600', not_configured: 'bg-slate-300' };
const HOURS = [24, 72, 168] as const;

/** The stored scheduled checks of one component as a strip, oldest first. The table beside it says the same in text. */
function Strip({ points }: { points: HealthPoint[] }) {
  if (points.length === 0) return <span className="text-xs text-slate-400">No scheduled checks yet</span>;
  const last = points.slice(-72);
  return (
    <span aria-hidden="true" className="flex h-4 items-stretch gap-px">
      {last.map((p) => (
        <span key={p.at} title={`${formatDateTime(p.at)}: ${p.status}`} className={`w-1 rounded-sm ${DOT[p.status] ?? 'bg-slate-300'}`} />
      ))}
    </span>
  );
}

function summary(points: HealthPoint[]) {
  const bad = points.filter((p) => p.status === 'down' || p.status === 'degraded').length;
  if (points.length === 0) return 'no history';
  return bad === 0 ? `all ${points.length} checks fine` : `${bad} of ${points.length} checks down or slow`;
}

/** System Operations: live dependency checks, their recent history and resource use (Control Center release 7). */
export function SystemHealthPage() {
  const navigate = useNavigate();
  const client = useQueryClient();
  const toast = useToast();
  const [hours, setHours] = useState<(typeof HOURS)[number]>(24);
  const health = useQuery({ queryKey: ['ops', 'health'], queryFn: opsApi.health, refetchInterval: 60_000 });
  const history = useQuery({ queryKey: ['ops', 'history', hours], queryFn: () => opsApi.history(hours) });
  const resources = useQuery({ queryKey: ['ops', 'resources'], queryFn: opsApi.resources });
  const run = useMutation({
    mutationFn: opsApi.runChecks,
    onSuccess: (r) => {
      toast.show(`Checks run. ${r.alerts.opened.length} alert(s) opened, ${r.alerts.resolved.length} resolved.`);
      void client.invalidateQueries({ queryKey: ['ops'] });
    },
  });

  const h = health.data;
  const down = h?.components.filter((c) => c.status === 'down') ?? [];
  const r = resources.data;

  return (
    <div className="space-y-6">
      <PageHeader
        title="System health"
        description="Each dependency is checked by calling it. Scheduled checks run every 5 minutes and feed the alerts."
        actions={
          <>
            <Link to="/operations/alerts" className={buttonClass('secondary')}>
              Alerts
            </Link>
            <button type="button" disabled={run.isPending} onClick={() => run.mutate()} className={buttonClass('primary')}>
              {run.isPending ? 'Running…' : 'Run checks now'}
            </button>
          </>
        }
      />
      {run.isError && <InlineError error={run.error} />}

      {health.isError ? (
        <InlineError error={health.error} onRetry={() => void health.refetch()} />
      ) : (
        <>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="Live" loading={health.isPending} value={h?.live ? 'Yes' : 'No'} hint="This API process answers" />
            <StatTile label="Ready" loading={health.isPending} value={h?.ready ? 'Yes' : 'No'} hint="Database and Redis answer, so the product can work" />
            <StatTile label="Down now" loading={health.isPending} value={down.length} hint={down.map((c) => c.label).join(', ') || 'Nothing down'} />
            <StatTile label="Checked" loading={health.isPending} value={h ? formatTime(h.checkedAt) : ''} hint="Refreshes every minute" />
          </div>
          {down.length > 0 && (
            <p role="alert" className="rounded-md border border-red-300 bg-red-50 p-3 text-sm text-red-900">
              {down.map((c) => c.label).join(', ')} {down.length === 1 ? 'is' : 'are'} down. An alert opens if this lasts for the sustain period set in the{' '}
              <Link className="underline" to="/operations/alerts">
                alert rules
              </Link>
              .
            </p>
          )}
        </>
      )}

      <Section
        title="Dependencies"
        description="Status now, and the scheduled checks kept for 14 days. Error text never includes connection details."
        actions={
          <label className="text-sm text-slate-600">
            History{' '}
            <Select value={hours} onChange={(e) => setHours(Number(e.target.value) as (typeof HOURS)[number])} className="rounded-md border border-slate-300 bg-white px-2 py-1">
              {HOURS.map((v) => (
                <option key={v} value={v}>
                  {v === 24 ? 'Last 24 hours' : v === 72 ? 'Last 3 days' : 'Last 7 days'}
                </option>
              ))}
            </Select>
          </label>
        }
      >
        <Table
          caption="Dependency checks"
          head={
            <>
              <th className={th}>Component</th>
              <th className={th}>Status</th>
              <th className={thNum}>Took</th>
              <th className={th}>What was found</th>
              <th className={th}>History</th>
            </>
          }
        >
          {health.isPending && (
            <EmptyRow cols={5}>
              <Skeleton className="h-4 w-1/2" />
            </EmptyRow>
          )}
          {h?.components.map((c) => {
            const points = history.data?.components[c.component] ?? [];
            return (
              <tr key={c.component}>
                <td className={td}>{c.label}</td>
                <td className={td}>
                  <StatusBadge status={c.status} tone={STATUS_TONE[c.status as ComponentStatus]} label={STATUS_LABEL[c.status as ComponentStatus]} />
                </td>
                <td className={tdNum}>{c.durationMs === null ? '–' : `${c.durationMs} ms`}</td>
                <td className={`${td} text-slate-600`}>{c.detail}</td>
                <td className={td}>
                  {c.status === 'not_checked' ? (
                    <span className="text-xs text-slate-400">Not recorded</span>
                  ) : (
                    <span className="flex flex-col gap-1">
                      <Strip points={points} />
                      <span className="text-xs text-slate-500">{history.isPending ? 'Loading…' : summary(points)}</span>
                    </span>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
        {history.isError && <InlineError error={history.error} onRetry={() => void history.refetch()} />}
      </Section>

      <Section title="Resources" description="Figures for this API instance come from its own counters since it started; the rest from the database.">
        {resources.isError ? (
          <InlineError error={resources.error} onRetry={() => void resources.refetch()} />
        ) : (
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <StatTile label="API p95" loading={resources.isPending} value={r?.api.p95Ms == null ? 'n/a' : `${r.api.p95Ms} ms`} hint={r && `p50 ${r.api.p50Ms ?? 'n/a'} ms · ${r.api.requests} requests`} />
            <StatTile label="API server errors" loading={resources.isPending} value={r?.api.serverErrors ?? ''} hint={r && (r.api.errorRatePct === null ? 'No requests yet' : `${r.api.errorRatePct}% of requests`)} />
            <StatTile label="Database size" loading={resources.isPending} value={r ? bytes(r.database.sizeBytes) : ''} hint={r && `${r.database.usagePct}% of ${bytes(r.database.limitBytes)}`} />
            <StatTile
              label="Database connections"
              loading={resources.isPending}
              value={r?.database.connections ? Object.values(r.database.connections).reduce((a, b) => a + b, 0) : 'n/a'}
              hint={r && `${r.database.longRunningQueries ?? 'n/a'} running over 30 s · ${r.database.slowQueries ?? 'n/a'} slow queries`}
            />
            <StatTile label="Tenant files" loading={resources.isPending} value={r ? bytes(r.storage.tenantFilesBytes) : ''} hint={r?.storage.failedUploadsNote} />
            <StatTile
              label="Disk free"
              loading={resources.isPending}
              value={r && r.storage.disk.length ? `${Math.min(...r.storage.disk.map((d) => d.freePct))}%` : 'n/a'}
              hint={h ? `CPU ${h.server.cpuLoadPct}% · memory ${h.server.memoryUsagePct}%` : undefined}
            />
            <StatTile label="Rate limit refusals" loading={resources.isPending} value={r?.rateLimits.refused ?? ''} hint="Last 24 hours" />
            <StatTile
              label="Document emails"
              loading={resources.isPending}
              value={r ? r.email.deliveries.reduce((a, d) => a + d.count, 0) : ''}
              hint={r && `${r.email.deliveries.filter((d) => ['FAILED', 'BOUNCED', 'COMPLAINED'].includes(d.status)).reduce((a, d) => a + d.count, 0)} failed, bounced or complained · 14 days`}
            />
          </div>
        )}
        {r && r.rateLimits.topTenants.length > 0 && (
          <Table
            caption="Tenants refused most by rate limits"
            head={
              <>
                <th className={th}>Tenant refused most (24 h)</th>
                <th className={thNum}>Refusals</th>
              </>
            }
          >
            {r.rateLimits.topTenants.map((t) => (
              <tr key={t.companyId ?? 'none'} {...rowOpenProps(!!t.companyId && (() => navigate(`/tenants/${t.companyId}/usage`)))}>
                <td className={td}>{t.companyId ? <Link className="underline" to={`/tenants/${t.companyId}/usage`}>{t.name ?? t.companyId}</Link> : 'Unknown'}</td>
                <td className={tdNum}>{t.refused}</td>
              </tr>
            ))}
          </Table>
        )}
        {r && <p className="text-xs text-slate-500">{r.database.slowQueryScope}. Slow query text is never shown.</p>}
      </Section>
    </div>
  );
}

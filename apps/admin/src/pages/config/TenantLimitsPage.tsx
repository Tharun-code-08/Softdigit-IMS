import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { OperatorAlertPolicy } from '@/components/OperatorAlertPolicy';
import { EmptyRow, ReasonedAction, Section, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { planLabel } from '@/lib/enterprise-api';
import { bytes, configCenterApi, type LimitRow, type QuotaPolicy, type RatePolicy } from '@/lib/ops-api';
import { Select } from '@/components/ui/Select';

const LABEL: Record<string, string> = {
  api_requests: 'API requests',
  storage_bytes: 'File storage',
  workflow_executions: 'Workflow runs',
  background_jobs: 'Background jobs',
  concurrent_jobs: 'Jobs at once',
  user_seats: 'User seats',
  integrations: 'Integrations',
  transactions: 'Transactions',
};
const SOURCE: Record<LimitRow['source'], string> = { override: 'Tenant override', plan: 'Plan default', none: 'No limit set' };
const MODES = ['informational', 'warning', 'soft', 'hard'] as const;

function amount(resource: string, v: string | number | null | undefined) {
  if (v === null || v === undefined) return 'unlimited';
  return resource === 'storage_bytes' ? bytes(Number(v)) : Number(v).toLocaleString();
}

function policy(resource: string, p: QuotaPolicy | null | undefined) {
  if (!p) return '–';
  return `${amount(resource, p.limit)} per ${p.period} · ${p.mode}`;
}

type Draft = Record<string, { limit: string; mode: QuotaPolicy['mode'] }>;

/**
 * A tenant's limits against their use, where each limit comes from, and what a change would do before anyone saves it
 * (Control Center release 7). Plan defaults are server configuration; overrides are per tenant.
 */
export function TenantLimitsPage() {
  const { companyId = '' } = useParams();
  const limits = useQuery({ queryKey: ['tenant-limits', companyId], queryFn: () => configCenterApi.limits(companyId), enabled: !!companyId });
  const qc = useQueryClient();
  const [draft, setDraft] = useState<Draft>({});
  const [saving, setSaving] = useState<Record<string, QuotaPolicy> | null>(null);
  const [rateDraft, setRateDraft] = useState({ limit: '', windowSeconds: '60' });
  const [savingRate, setSavingRate] = useState<RatePolicy | null>(null);
  const reload = () => void qc.invalidateQueries({ queryKey: ['tenant-limits', companyId] });
  const preview = useMutation({ mutationFn: (proposed: Record<string, QuotaPolicy>) => configCenterApi.previewLimits(companyId, proposed) });
  const data = limits.data;

  const proposed = (): Record<string, QuotaPolicy> => {
    const out: Record<string, QuotaPolicy> = {};
    for (const row of data?.resources ?? []) {
      const d = draft[row.resource];
      const base = row.override ?? row.planDefault;
      if (d && d.limit.trim() !== '') {
        out[row.resource] = { limit: Number(d.limit), period: base?.period ?? (row.resource === 'storage_bytes' ? 'lifetime' : 'month'), mode: d.mode, warningPercent: base?.warningPercent ?? 80 };
      } else if (row.override) {
        out[row.resource] = row.override;
      }
    }
    return out;
  };
  const invalid = Object.entries(draft).some(([, d]) => d.limit.trim() !== '' && !(Number.isInteger(Number(d.limit)) && Number(d.limit) >= 0));
  const byResource = new Map((preview.data?.resources ?? []).map((r) => [r.resource, r]));

  return (
    <div className="space-y-6">
      <PageHeader level={2} title="Limits" description={data ? `${planLabel(data.plan)} plan. ${data.planSource}` : 'Limits, use and where each limit comes from.'} />
      {limits.isError && <InlineError error={limits.error} onRetry={() => void limits.refetch()} />}

      <Section title="Limits and use" description="Use is counted for the current period. Over a hard limit, new work is refused; soft and warning limits only alert.">
        <Table
          caption="Limits and use"
          head={
            <>
              <th className={th}>Resource</th>
              <th className={th}>In effect</th>
              <th className={th}>From</th>
              <th className={th}>Plan default</th>
              <th className={th}>Used</th>
              <th className={th}>Try a new limit</th>
              <th className={th}>After the change</th>
            </>
          }
        >
          {limits.isPending && <EmptyRow cols={7}>Loading…</EmptyRow>}
          {data?.resources.map((r) => {
            const after = byResource.get(r.resource);
            const d = draft[r.resource] ?? { limit: '', mode: (r.effective?.mode ?? 'hard') as QuotaPolicy['mode'] };
            return (
              <tr key={r.resource}>
                <td className={td}>{LABEL[r.resource] ?? r.resource}</td>
                <td className={td}>{policy(r.resource, r.effective)}</td>
                <td className={td}>{SOURCE[r.source]}</td>
                <td className={`${td} text-slate-600`}>{policy(r.resource, r.planDefault)}</td>
                <td className={td}>
                  {r.usage ? amount(r.resource, r.usage.used) : <span className="text-slate-400">not counted</span>}
                  {r.overNow && (
                    <>
                      {' '}
                      <StatusBadge status="OVER" tone="danger" label="over limit" />
                    </>
                  )}
                </td>
                <td className={td}>
                  <span className="flex flex-wrap gap-1">
                    <label>
                      <span className="sr-only">New {LABEL[r.resource]} limit</span>
                      <input
                        inputMode="numeric"
                        value={d.limit}
                        placeholder={r.effective?.limit?.toString() ?? 'none'}
                        onChange={(e) => setDraft({ ...draft, [r.resource]: { ...d, limit: e.target.value } })}
                        className="w-28 rounded-md border border-slate-300 bg-white px-2 py-1 text-right tabular-nums"
                      />
                    </label>
                    <label>
                      <span className="sr-only">{LABEL[r.resource]} mode</span>
                      <Select value={d.mode} onChange={(e) => setDraft({ ...draft, [r.resource]: { ...d, mode: e.target.value as QuotaPolicy['mode'] } })} className="rounded-md border border-slate-300 bg-white px-1 py-1">
                        {MODES.map((m) => (
                          <option key={m} value={m}>
                            {m}
                          </option>
                        ))}
                      </Select>
                    </label>
                  </span>
                </td>
                <td className={td}>
                  {after?.changes ? (
                    <>
                      {policy(r.resource, after.proposed)}
                      {after.blocksAfter ? (
                        <span className="block text-xs font-medium text-red-700">Current use is over it: new work would be refused.</span>
                      ) : after.overAfter ? (
                        <span className="block text-xs text-amber-800">Current use is over it: alerts only.</span>
                      ) : (
                        <span className="block text-xs text-emerald-700">Current use fits.</span>
                      )}
                    </>
                  ) : (
                    <span className="text-slate-400">{preview.data ? 'No change' : '–'}</span>
                  )}
                </td>
              </tr>
            );
          })}
        </Table>
        <div className="flex flex-wrap items-center gap-2">
          <button type="button" disabled={!data || invalid || preview.isPending} onClick={() => preview.mutate(proposed())} className={buttonClass('primary')}>
            {preview.isPending ? 'Checking…' : 'Preview the change'}
          </button>
          <button
            type="button"
            disabled={Object.keys(draft).length === 0}
            onClick={() => {
              setDraft({});
              preview.reset();
            }}
            className={buttonClass('secondary')}
          >
            Clear
          </button>
          <button type="button" disabled={!data || invalid || !preview.data || preview.isPending} onClick={() => setSaving(proposed())} className={buttonClass('secondary')}>
            Save…
          </button>
          {invalid && <p className="text-sm text-red-700">A limit is a whole number of 0 or more.</p>}
          <p className="text-xs text-slate-500">Preview first, then save with a reason. A save over someone else’s newer change is refused.</p>
        </div>
        {preview.isError && <InlineError error={preview.error} />}
      </Section>

      {data && (
        <Section title="Request rate" description="Requests per window before the API answers 429.">
          <p className="text-sm text-slate-700">
            {data.rate.effective ? `${(data.rate.effective as { limit?: number }).limit ?? '?'} requests per ${(data.rate.effective as { windowSeconds?: number }).windowSeconds ?? 60} s` : 'No rate limit'} · {SOURCE[data.rate.source]}
          </p>
          <form
            className="flex flex-wrap items-end gap-2"
            onSubmit={(e) => {
              e.preventDefault();
              setSavingRate({ limit: Number(rateDraft.limit), windowSeconds: Number(rateDraft.windowSeconds) });
            }}
          >
            <label className="text-sm">
              Requests
              <input required inputMode="numeric" pattern="[1-9][0-9]*" value={rateDraft.limit} onChange={(e) => setRateDraft({ ...rateDraft, limit: e.target.value })} className="mt-1 block w-28 rounded-md border border-slate-300 px-2 py-1 text-right" />
            </label>
            <label className="text-sm">
              per seconds
              <input required inputMode="numeric" pattern="[1-9][0-9]*" value={rateDraft.windowSeconds} onChange={(e) => setRateDraft({ ...rateDraft, windowSeconds: e.target.value })} className="mt-1 block w-20 rounded-md border border-slate-300 px-2 py-1 text-right" />
            </label>
            <button type="submit" className={buttonClass('secondary')}>
              Save rate…
            </button>
          </form>
        </Section>
      )}

      {companyId && <OperatorAlertPolicy companyId={companyId} />}

      {saving && data && (
        <ReasonedAction
          title="Save these limits for this shop?"
          confirmLabel="Save limits"
          tone={(preview.data?.resources ?? []).some((r) => r.blocksAfter) ? 'danger' : 'default'}
          run={(reason, requestId) => configCenterApi.saveQuotas(companyId, { value: saving, reason, requestId, expectedVersion: data.versions?.quotas ?? null })}
          onDone={() => {
            setSaving(null);
            setDraft({});
            preview.reset();
            reload();
          }}
          onCancel={() => setSaving(null)}
        >
          <p className="text-sm text-slate-700">
            {(preview.data?.resources ?? []).filter((r) => r.changes).length} limits change.
            {(preview.data?.resources ?? []).some((r) => r.blocksAfter) && ' Current use is already over a new hard limit: new work of that kind is refused at once.'}
          </p>
        </ReasonedAction>
      )}
      {savingRate && data && (
        <ReasonedAction
          title={`Allow ${savingRate.limit} requests per ${savingRate.windowSeconds} s for this shop?`}
          confirmLabel="Save rate"
          run={(reason, requestId) => configCenterApi.saveRate(companyId, { value: savingRate, reason, requestId, expectedVersion: data.versions?.rate ?? null })}
          onDone={() => {
            setSavingRate(null);
            setRateDraft({ limit: '', windowSeconds: '60' });
            reload();
          }}
          onCancel={() => setSavingRate(null)}
        >
          <p className="text-sm text-slate-700">Applies to this shop’s next request.</p>
        </ReasonedAction>
      )}
    </div>
  );
}

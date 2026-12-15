import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { ReasonedAction } from '@/components/OpsBits';
import { errorMessage } from '@/lib/api';
import { featureFlagAdminApi, type FeatureFlag } from '@/lib/workflow-admin-api';

/** What switching a flag does to the shop, said in the confirmation. Flags not listed get the general line. */
const CONSEQUENCE: Record<string, string> = {
  'new-pricing':
    'This shop will see the 2027 prices: GST on top, yearly prices only, upgrade credit and downgrade at renewal. Its next checkout and renewal use them.',
};

/**
 * One shop's workflow feature flags. Each switch opens a dialog that asks why (kept on the platform audit trail)
 * and says what changes, so a stray click cannot change how a shop works or what it is charged.
 */
export function FeatureFlagsPage() {
  const { companyId = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['features', companyId], queryFn: () => featureFlagAdminApi.list(companyId) });
  const [pending, setPending] = useState<FeatureFlag | null>(null);
  return (
    <div className="space-y-4">
      <h2 className="text-xl font-semibold">Feature flags</h2>
      <p className="text-sm text-slate-600">Tenant overrides are audited and resolved server-side. Each change asks why.</p>
      {q.isError && <p role="alert" className="text-red-700">{errorMessage(q.error)}</p>}
      <div className="divide-y rounded border">
        {(q.data ?? []).map((f) => (
          <label key={f.feature} className="flex items-center justify-between p-3">
            <span>
              <b>{f.feature}</b>
              <small className="ml-2 text-slate-500">
                {f.source}
                {!f.tenantWritable && ' · platform controlled'}
              </small>
            </span>
            <input type="checkbox" className="h-4 w-4 accent-slate-900" checked={f.enabled} disabled={pending !== null} onChange={() => setPending(f)} />
          </label>
        ))}
      </div>
      {pending && (
        <ReasonedAction
          title={`Turn ${pending.feature} ${pending.enabled ? 'off' : 'on'} for this shop?`}
          confirmLabel={pending.enabled ? 'Turn off' : 'Turn on'}
          tone={pending.feature === 'new-pricing' ? 'danger' : 'default'}
          requireText={pending.feature === 'new-pricing' ? pending.feature : undefined}
          run={(reason, requestId) => featureFlagAdminApi.set(companyId, pending.feature, !pending.enabled, reason, requestId)}
          onDone={() => {
            setPending(null);
            void qc.invalidateQueries({ queryKey: ['features', companyId] });
          }}
          onCancel={() => setPending(null)}
        >
          <p className="text-sm text-slate-700">{CONSEQUENCE[pending.feature] ?? 'The change applies to this shop at once and is kept on the platform audit trail.'}</p>
        </ReasonedAction>
      )}
    </div>
  );
}

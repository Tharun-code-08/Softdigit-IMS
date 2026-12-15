import { useQuery, useQueryClient } from '@tanstack/react-query';
import { useState } from 'react';
import { useParams } from 'react-router-dom';
import { EmptyRow, ReasonedAction, Section, Table, td, th } from '@/components/OpsBits';
import { buttonClass } from '@/components/ui/button';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { StatusBadge } from '@/components/ui/StatusBadge';
import { planLabel } from '@/lib/enterprise-api';
import { featureLabel, plansApi, type ShopFeatures } from '@/lib/plans-api';

type Row = ShopFeatures['features'][number];
const day = (iso: string) => new Date(iso).toLocaleDateString('en-IN', { day: 'numeric', month: 'short', year: 'numeric' });

/** Tomorrow as yyyy-mm-dd, the earliest end date the form offers. */
function tomorrow() {
  const d = new Date(Date.now() + 86_400_000);
  return d.toISOString().slice(0, 10);
}

/**
 * Features for one shop: what its plan includes, and features unlocked for it alone as a deal (release 11). A grant
 * opens exactly one feature for this shop, says why, and ends on its date if it has one; nobody is emailed.
 */
export function TenantPlanFeaturesPage() {
  const { companyId = '' } = useParams();
  const qc = useQueryClient();
  const q = useQuery({ queryKey: ['shop-features', companyId], queryFn: () => plansApi.shop(companyId), enabled: !!companyId });
  const [granting, setGranting] = useState<Row | null>(null);
  const [closing, setClosing] = useState<Row | null>(null);
  const [endsOn, setEndsOn] = useState('');
  const done = (next: ShopFeatures) => {
    qc.setQueryData(['shop-features', companyId], next);
    setGranting(null);
    setClosing(null);
    setEndsOn('');
  };
  return (
    <div className="space-y-6">
      <PageHeader level={2} title="Plan features" description={q.data ? `${planLabel(q.data.plan)} plan. Unlock a feature here for this shop only.` : 'What this shop’s plan includes, and features unlocked for it.'} />
      {q.isError && <InlineError error={q.error} onRetry={() => void q.refetch()} />}
      <Section title="Features" description="Included comes from the plan. A grant adds one feature for this shop, with a reason, until its end date if it has one.">
        <Table
          caption="Plan features for this shop"
          head={
            <>
              <th className={th}>Feature</th>
              <th className={th}>Now</th>
              <th className={th}>Grant</th>
              <th className={th}></th>
            </>
          }
        >
          {q.isPending && <EmptyRow cols={4}>Loading…</EmptyRow>}
          {q.data?.features.map((f) => (
            <tr key={f.feature}>
              <td className={td}>{featureLabel(f.feature)}</td>
              <td className={td}>
                {f.inPlan ? <StatusBadge status="PLAN" tone="neutral" label="In plan" /> : f.granted ? <StatusBadge status="GRANTED" tone="success" label="Granted" /> : <span className="text-slate-400">Not open</span>}
              </td>
              <td className={`${td} text-xs text-slate-600`}>
                {f.grant && (
                  <>
                    {f.grant.state === 'active' ? (f.grant.endsAt ? `Until ${day(f.grant.endsAt)}` : 'No end date') : f.grant.state === 'ended' ? `Ended ${day(f.grant.endsAt!)}` : `Closed ${day(f.grant.revokedAt!)} by ${f.grant.revokedByEmail ?? 'an admin'}`}
                    {' · '}“{f.grant.reason}” · {f.grant.grantedByEmail}
                  </>
                )}
              </td>
              <td className={td}>
                {!f.inPlan && !f.granted && (
                  <button type="button" className={buttonClass('secondary')} onClick={() => setGranting(f)}>
                    Unlock
                  </button>
                )}
                {f.granted && (
                  <button type="button" className={buttonClass('secondary')} onClick={() => setClosing(f)}>
                    Close now
                  </button>
                )}
              </td>
            </tr>
          ))}
        </Table>
      </Section>

      {granting && (
        <ReasonedAction
          title={`Unlock ${featureLabel(granting.feature)} for this shop?`}
          confirmLabel="Unlock"
          reasonLabel="Why (the deal, who agreed it)"
          run={(reason, requestId) => plansApi.grant(companyId, { feature: granting.feature, reason, requestId, ...(endsOn ? { endsAt: new Date(`${endsOn}T23:59:59+05:30`).toISOString() } : {}) })}
          onDone={done}
          onCancel={() => {
            setGranting(null);
            setEndsOn('');
          }}
        >
          <p className="text-sm text-slate-700">Only this feature opens, only for this shop, at once. The shop is not emailed.</p>
          <label className="mt-3 block text-sm">
            Ends on (optional, end of that day in India)
            <input type="date" min={tomorrow()} value={endsOn} onChange={(e) => setEndsOn(e.target.value)} className="mt-1 block rounded-md border border-slate-300 px-2 py-1" />
          </label>
          <p className="mt-1 text-xs text-slate-500">Leave empty to keep it open until someone closes it.</p>
        </ReasonedAction>
      )}
      {closing && (
        <ReasonedAction
          title={`Close ${featureLabel(closing.feature)} for this shop now?`}
          confirmLabel="Close now"
          tone="danger"
          run={(reason, requestId) => plansApi.revoke(companyId, closing.feature, { reason, requestId })}
          onDone={done}
          onCancel={() => setClosing(null)}
        >
          <p className="text-sm text-slate-700">The shop loses this feature at once; what it already made stays readable.</p>
        </ReasonedAction>
      )}
    </div>
  );
}

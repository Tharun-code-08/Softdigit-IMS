import { useQuery } from '@tanstack/react-query';
import { EmptyRow, Section, Table, td, th } from '@/components/OpsBits';
import { InlineError } from '@/components/ui/InlineError';
import { PageHeader } from '@/components/ui/PageHeader';
import { planLabel } from '@/lib/enterprise-api';
import { featureLabel, plansApi, type PlanKey } from '@/lib/plans-api';

const LIMIT_LABEL: Record<string, string> = { maxUsers: 'Users', maxWarehouses: 'Warehouses', maxSkus: 'Products (SKUs)', maxIntegrations: 'Integrations' };
const IMPORT_LABEL: Record<string, string> = { maxFileBytes: 'Largest import file', maxRowsPerImport: 'Rows per import', maxImportsPerMonth: 'Imports per month', maxConcurrentImports: 'Imports at once' };

const n = (v: unknown) => (v === null || v === undefined ? 'No limit' : typeof v === 'number' ? v.toLocaleString('en-IN') : String(v));
const mb = (v: unknown) => (typeof v === 'number' ? `${Math.round(v / 1024 / 1024)} MB` : n(v));

/**
 * The plans as the server enforces them, read only (release 11). Changing what a plan includes is a code change;
 * a shop that needs something extra gets a feature grant or an Enterprise record from its own page.
 */
export function PlansPage() {
  const q = useQuery({ queryKey: ['platform-plans'], queryFn: plansApi.plans });
  const d = q.data;
  const plans: PlanKey[] = d?.plans ?? ['TRIAL', 'PRO', 'PLUS'];
  const head = (
    <>
      <th className={th}>What</th>
      {plans.map((p) => (
        <th key={p} className={th}>
          {planLabel(p)}
        </th>
      ))}
    </>
  );
  return (
    <div className="space-y-6">
      <PageHeader title="Plans" description="What each plan includes, as the server enforces it today. Read only: a change here needs a release." />
      {q.isError && <InlineError error={q.error} onRetry={() => void q.refetch()} />}

      {d && (
        <p className="text-sm text-slate-700">
          Per shop on top of the plan: {d.perShop.featureGrantsInForce} feature {d.perShop.featureGrantsInForce === 1 ? 'grant' : 'grants'} in force, {d.perShop.enterpriseRecords} Enterprise{' '}
          {d.perShop.enterpriseRecords === 1 ? 'record' : 'records'}. Set these from the shop’s own pages.
        </p>
      )}

      <Section title="Features by plan">
        <Table caption="Features by plan" head={head}>
          {q.isPending && <EmptyRow cols={plans.length + 1}>Loading…</EmptyRow>}
          {d?.features.map((f) => (
            <tr key={f.feature}>
              <td className={td}>{featureLabel(f.feature)}</td>
              {plans.map((p) => (
                <td key={p} className={td}>
                  {f.plans[p] ? 'Included' : <span className="text-slate-400">Not included</span>}
                </td>
              ))}
            </tr>
          ))}
        </Table>
      </Section>

      <Section title="Limits">
        <Table caption="Limits by plan" head={head}>
          {d &&
            Object.keys(LIMIT_LABEL).map((k) => (
              <tr key={k}>
                <td className={td}>{LIMIT_LABEL[k]}</td>
                {plans.map((p) => (
                  <td key={p} className={`${td} tabular-nums`}>
                    {n(d.limits[p]?.[k])}
                  </td>
                ))}
              </tr>
            ))}
          {d &&
            Object.keys(IMPORT_LABEL).map((k) => (
              <tr key={k}>
                <td className={td}>{IMPORT_LABEL[k]}</td>
                {plans.map((p) => {
                  const v = (d.imports[p] as Record<string, unknown> | undefined)?.[k];
                  return (
                    <td key={p} className={`${td} tabular-nums`}>
                      {k === 'maxFileBytes' ? mb(v) : n(v)}
                    </td>
                  );
                })}
              </tr>
            ))}
          {d &&
            ([
              ['Custom fields per module', d.customFieldsPerModule],
              ['Mail a day from the shop’s own address', d.mailPerDay.workspaceAddress],
              ['Mail a day through the platform relay', d.mailPerDay.platformRelay],
            ] as const).map(([label, byPlan]) => (
              <tr key={label}>
                <td className={td}>{label}</td>
                {plans.map((p) => (
                  <td key={p} className={`${td} tabular-nums`}>
                    {n(byPlan[p])}
                  </td>
                ))}
              </tr>
            ))}
          {d && (
            <tr>
              <td className={td}>AI allowance per person, each month</td>
              {plans.map((p) => (
                <td key={p} className={`${td} tabular-nums`}>
                  US$ {(d.aiAllowanceCents[p] / 100).toFixed(2)}
                </td>
              ))}
            </tr>
          )}
        </Table>
      </Section>

      {d && (
        <Section title="Trial" description="How long a trial lasts, and the most of each document it can create.">
          <p className="text-sm text-slate-700">
            {d.trial.daysNow} days now; {d.trial.daysNewPricing} days for shops on the 2027 pricing.
          </p>
          <Table caption="Trial document caps" head={<><th className={th}>Document</th><th className={th}>At most</th></>}>
            {Object.entries(d.trial.documentCaps).map(([k, cap]) => (
              <tr key={k}>
                <td className={td}>{cap.label}</td>
                <td className={`${td} tabular-nums`}>{cap.limit}</td>
              </tr>
            ))}
          </Table>
        </Section>
      )}

      {d && (
        <Section title="Set on the server" description="Server settings that change a plan without a release. Empty: every figure above is the built-in one.">
          {d.serverOverrides.length === 0 ? (
            <p className="text-sm text-slate-600">None set.</p>
          ) : (
            <ul className="list-disc pl-5 text-sm text-slate-700">
              {d.serverOverrides.map((o) => (
                <li key={o.name}>
                  <code>{o.name}</code> = {o.value}
                </li>
              ))}
            </ul>
          )}
        </Section>
      )}
    </div>
  );
}

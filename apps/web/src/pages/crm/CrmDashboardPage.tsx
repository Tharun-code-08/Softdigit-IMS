import { Link } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Panel } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { SavedBoxes } from '@/features/crm/builder/SavedBoxes';
import { useDashboard, useSetup } from '@/features/crm/hooks';
import { DashboardBoxes } from '@/features/crm/reports/DashboardBoxes';
import { TeamPanel } from '@/features/crm/targets/TeamPanel';
import type { Dashboard } from '@/features/crm/types';

/** Where the leads stand today, and the reports chosen for this page. Every number opens its records. */
export function CrmDashboardPage() {
  const setup = useSetup();
  const off = setup.data?.document.features.dashboard === false;
  const dashboard = useDashboard(!off);
  return (
    <AppLayout>
      <PageHeader title="Dashboard" description="Over the leads and deals you may see" />
      {off ? <SwitchedOff what="The dashboard" /> : <QueryState query={dashboard} what="dashboard" rows={8} cols={3} isEmpty={() => false}>{(data) => <Today data={data} />}</QueryState>}
      {!off ? <div className="mt-4"><TeamPanel /></div> : null}
      {!off && setup.data ? <DashboardBoxes setup={setup.data} /> : null}
      {!off && setup.data?.document.features.reportBuilder ? <SavedBoxes /> : null}
    </AppLayout>
  );
}

/** The counts by status, always there. Follow-ups and the rest are boxes the shop chooses and orders. */
function Today({ data }: { data: Dashboard }) {
  const most = Math.max(1, ...data.statuses.map((one) => one.leads));
  return (
    <Panel title="All leads by status" action={<Link to="/crm/leads" className="text-sm underline underline-offset-4">Open leads <span className="font-semibold tabular-nums">{data.open}</span></Link>}>
      <ul className="space-y-2.5 text-sm">
        {data.statuses.map((one) => (
          <li key={one.key}>
            <Link to={`/crm/leads?status=${one.key}`} className="grid grid-cols-[8rem_minmax(0,1fr)_2.5rem] items-center gap-3">
              <span className="truncate" title={one.name}>{one.name}</span>
              <span aria-hidden="true" className="h-2 rounded-full bg-muted"><span className="block h-2 rounded-full bg-primary" style={{ width: `${(one.leads / most) * 100}%` }} /></span>
              <span className="text-right tabular-nums">{one.leads}</span>
            </Link>
          </li>
        ))}
      </ul>
    </Panel>
  );
}

export default CrmDashboardPage;

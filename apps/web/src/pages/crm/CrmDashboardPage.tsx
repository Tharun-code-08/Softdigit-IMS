import { Link } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Panel } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useDashboard, useSetup } from '@/features/crm/hooks';
import { DashboardBoxes } from '@/features/crm/reports/DashboardBoxes';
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
      {!off && setup.data ? <DashboardBoxes setup={setup.data} /> : null}
    </AppLayout>
  );
}

function Today({ data }: { data: Dashboard }) {
  const most = Math.max(1, ...data.statuses.map((one) => one.leads));
  const waits = [['Open leads', data.open, '/crm/leads'], ['Follow-ups today', data.today, '/crm/leads?quick=today'], ['Overdue', data.overdue, '/crm/leads?quick=overdue']] as const;
  return (
    <div className="grid gap-4 lg:grid-cols-2">
      <Panel title="All leads by status">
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
      <Panel title="Work that waits">
        <ul className="grid grid-cols-2 gap-3 text-sm">
          {waits.map(([label, value, to]) => (
            <li key={label}><Link to={to} className="block rounded-lg bg-muted/60 p-3"><span className="block text-muted-foreground">{label}</span><span className="text-xl font-semibold tabular-nums">{value}</span></Link></li>
          ))}
        </ul>
      </Panel>
    </div>
  );
}

export default CrmDashboardPage;

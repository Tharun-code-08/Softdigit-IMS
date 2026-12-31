import { Link } from 'react-router-dom';
import { QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Panel } from '../components/bits';
import type { ReportKey, Setup } from '../types';
import { useReport, useReportList } from './hooks';
import { reportName } from './names';
import { HowCounted, ReportTable } from './ReportTable';

/** The reports the setup puts on the dashboard, in its order, as far as this person may open them. */
export function DashboardBoxes({ setup }: { setup: Setup }) {
  const list = useReportList(setup.document.dashboardBoxes.length > 0);
  const shown = setup.document.dashboardBoxes.filter((key) => list.data?.some((one) => one.key === key));
  return (
    <>
      <div className="mt-6 mb-3 flex flex-wrap items-center gap-2">
        {setup.mayChange.includes('dashboardBoxes') ? <Button asChild variant="ghost" size="sm"><Link to="/crm/settings">Choose the boxes</Link></Button> : null}
        <Button asChild variant="outline" size="sm" className="ml-auto"><Link to="/crm/reports">All reports</Link></Button>
      </div>
      <div className="grid gap-4 lg:grid-cols-2">{shown.map((key) => <Box key={key} report={key} />)}</div>
    </>
  );
}

function Box({ report }: { report: ReportKey }) {
  const found = useReport(report);
  return (
    <Panel title={reportName(report)}>
      <QueryState query={found} what="report" rows={3} cols={2} isEmpty={() => false}>{(data) => <><HowCounted report={data} /><ReportTable report={data} /></>}</QueryState>
    </Panel>
  );
}

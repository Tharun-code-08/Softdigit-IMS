import { Link } from 'react-router-dom';
import { QueryState } from '@/components/shared';
import { Panel } from '../components/bits';
import { useSaved, useWorked } from './hooks';
import type { SavedReport } from './types';
import { WorkedTable } from './WorkedTable';

/** Saved reports somebody put on the dashboard, as far as this person may open them. */
export function SavedBoxes() {
  const list = useSaved(true);
  if (!list.data?.length) return null;
  return <div className="mt-4 grid gap-4 lg:grid-cols-2">{list.data.map((report) => <Box key={report.id} report={report} />)}</div>;
}

function Box({ report }: { report: SavedReport }) {
  const worked = useWorked(report.id);
  return (
    <Panel title={report.name} action={<Link to={`/crm/reports?view=own&report=${report.id}`} className="text-sm text-primary hover:underline">Open</Link>}>
      <QueryState query={worked} what="report" rows={3} cols={2} isEmpty={() => false}>{(data) => <WorkedTable worked={data} most={8} />}</QueryState>
    </Panel>
  );
}

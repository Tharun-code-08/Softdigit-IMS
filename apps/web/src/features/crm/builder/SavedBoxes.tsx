import { Link } from 'react-router-dom';
import { QueryState } from '@/components/shared';
import { Panel } from '../components/bits';
import { useWorked } from './hooks';
import type { SavedReport } from './types';
import { WorkedTable } from './WorkedTable';

/** A saved report as a box of the dashboard. */
export function SavedBox({ report }: { report: SavedReport }) {
  const worked = useWorked(report.id);
  return (
    <Panel title={report.name} action={<Link to={`/crm/reports?view=own&report=${report.id}`} className="text-sm text-primary hover:underline">Open</Link>}>
      <QueryState query={worked} what="report" rows={3} cols={2} isEmpty={() => false}>{(data) => <WorkedTable worked={data} most={8} />}</QueryState>
    </Panel>
  );
}

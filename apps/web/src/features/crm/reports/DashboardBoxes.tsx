import { useState, type ReactNode } from 'react';
import { Link } from 'react-router-dom';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Switch } from '@/components/ui/switch';
import { getApiErrorMessage } from '@/lib/api-error';
import { useSaved } from '../builder/hooks';
import { SavedBox } from '../builder/SavedBoxes';
import { Panel } from '../components/bits';
import { moved } from '../setup/draft';
import { Order } from '../setup/parts';
import { TeamPanel } from '../targets/TeamPanel';
import type { ReportKey, Setup } from '../types';
import { useMyDashboard, useReport, useReportList, useSetMyDashboard } from './hooks';
import { reportName } from './names';
import { HowCounted, ReportTable } from './ReportTable';

/** Every box this person may have: its name, and how it is drawn. */
type Box = { id: string; name: string; show: ReactNode };

/**
 * The dashboard: the boxes the setup puts there, in its order, or those this person chose for themselves. A box is only
 * there while its reader may open the report behind it. `today` is the box of the leads by status.
 */
export function DashboardBoxes({ setup, today }: { setup: Setup; today: ReactNode }) {
  const { features, dashboardBoxes } = setup.document;
  const reports = useReportList();
  const saved = useSaved(false, features.reportBuilder);
  const mine = useMyDashboard();
  const [arranging, setArranging] = useState(false);

  const all: Box[] = [
    { id: 'statuses', name: 'All leads by status', show: today },
    { id: 'team', name: 'Targets', show: <TeamPanel /> },
    ...(reports.data ?? []).map((one) => ({ id: one.key, name: reportName(one.key), show: <ReportBox report={one.key} /> })),
    ...(saved.data ?? []).map((one) => ({ id: `saved:${one.id}`, name: one.name, show: <SavedBox report={one} /> })),
  ];
  const ofTheShop = ['statuses', 'team', ...dashboardBoxes, ...(saved.data ?? []).filter((one) => one.onDashboard).map((one) => `saved:${one.id}`)];
  const chosen = mine.data?.boxes ?? ofTheShop;
  const shown = chosen.flatMap((id) => all.find((one) => one.id === id) ?? []);

  return (
    <>
      <div className="mb-3 flex flex-wrap items-center gap-2">
        <Button type="button" variant="ghost" size="sm" aria-expanded={arranging} disabled={!mine.data} onClick={() => setArranging(!arranging)}>{mine.data?.boxes ? 'My own dashboard' : 'Make it my own'}</Button>
        {setup.mayChange.includes('dashboardBoxes') ? <Button asChild variant="ghost" size="sm"><Link to="/crm/settings">Choose the boxes for everybody</Link></Button> : null}
        <Button asChild variant="outline" size="sm" className="ml-auto"><Link to="/crm/reports">All reports</Link></Button>
      </div>
      {arranging ? <Arrange all={all} chosen={shown.map((one) => one.id)} own={Boolean(mine.data?.boxes)} onDone={() => setArranging(false)} /> : null}
      <div className="grid gap-4 lg:grid-cols-2">{shown.map((one) => <div key={one.id} className="min-w-0">{one.show}</div>)}</div>
      {shown.length === 0 ? <p className="text-sm text-muted-foreground">No box is chosen.</p> : null}
    </>
  );
}

/** Which boxes, and in which order, for this person alone. */
function Arrange({ all, chosen, own, onDone }: { all: Box[]; chosen: string[]; own: boolean; onDone: () => void }) {
  const save = useSetMyDashboard();
  const [boxes, setBoxes] = useState(chosen);
  const rows = [...boxes.flatMap((id) => all.find((one) => one.id === id) ?? []), ...all.filter((one) => !boxes.includes(one.id))];
  const send = (next: string[] | null, said: string) => save.mutate(next, { onSuccess: () => { toast.success(said); onDone(); }, onError: (error) => toast.error(getApiErrorMessage(error, 'Could not save your dashboard')) });
  return (
    <Panel title="My own dashboard" className="mb-4">
      <p className="mb-3 text-sm text-muted-foreground">Only you see it this way.</p>
      <ul className="space-y-2">
        {rows.map((one) => {
          const at = boxes.indexOf(one.id);
          return (
            <li key={one.id} className="flex items-center gap-3">
              <Switch aria-label={`${one.name} on my dashboard`} checked={at >= 0} onCheckedChange={(on) => setBoxes(on ? [...boxes, one.id] : boxes.filter((id) => id !== one.id))} />
              <span className="min-w-0 flex-1 text-sm">{one.name}</span>
              {at >= 0 ? <Order name={one.name} at={at} last={boxes.length - 1} onMove={(by) => setBoxes(moved(boxes, at, by))} /> : null}
            </li>
          );
        })}
      </ul>
      <div className="mt-4 flex flex-wrap gap-2">
        <Button type="button" size="sm" loading={save.isPending} onClick={() => send(boxes, 'This is your dashboard now')}>Save for me</Button>
        {own ? <Button type="button" size="sm" variant="outline" disabled={save.isPending} onClick={() => send(null, 'You see the dashboard of the shop again')}>Use the shop's dashboard</Button> : null}
        <Button type="button" size="sm" variant="ghost" onClick={onDone}>Cancel</Button>
      </div>
    </Panel>
  );
}

function ReportBox({ report }: { report: ReportKey }) {
  const found = useReport(report);
  return (
    <Panel title={reportName(report)}>
      <QueryState query={found} what="report" rows={3} cols={2} isEmpty={() => false}>{(data) => <><HowCounted report={data} /><ReportTable report={data} /></>}</QueryState>
    </Panel>
  );
}

import { useState } from 'react';
import { Link } from 'react-router-dom';
import { QueryState } from '@/components/shared';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { formatMoney } from '@/lib/format-money';
import { useCrmAccess } from '../access';
import { Chips, Panel } from '../components/bits';
import { monthName, usePerformance, type Against, type Figures, type Performance } from './hooks';

const MEASURES = [{ value: 'wonValue', label: 'Money won' }, { value: 'dealsWon', label: 'Deals won' }, { value: 'newLeads', label: 'New leads' }, { value: 'calls', label: 'Calls' }, { value: 'callsToday', label: 'Calls today' }] as const;
type Measure = (typeof MEASURES)[number]['value'];
const shown = (measure: Measure, value: number) => (measure === 'wonValue' ? formatMoney(value) : value.toLocaleString('en-IN'));
const share = ({ now, target }: Against) => (target ? Math.round((now / target) * 100) : null);

/** How far on the way to the target, in words for a reader and as a bar for everybody else. */
function Way({ against }: { against: Against }) {
  const done = share(against);
  if (done === null) return <span className="text-muted-foreground">No target</span>;
  return (
    <span className="flex items-center gap-2">
      <span aria-hidden="true" className="h-2 w-20 rounded-full bg-muted"><span className="block h-2 rounded-full bg-primary" style={{ width: `${Math.min(100, done)}%` }} /></span>
      <span className="tabular-nums">{done}%</span>
    </span>
  );
}

/** Targets of the month and who stands where: one's own line, or those of everybody whose leads one may see. */
export function TeamPanel() {
  const performance = usePerformance();
  const access = useCrmAccess();
  return (
    <Panel title={performance.data ? `Targets in ${monthName(performance.data.month)}` : 'Targets'} action={access.manage ? <Link to="/crm/reports?view=targets" className="text-sm underline underline-offset-4">Set targets</Link> : undefined}>
      <QueryState query={performance} what="targets" rows={3} cols={3} isEmpty={() => false}>
        {(data) => (data.people.length === 0 ? <p className="text-sm text-muted-foreground">No targets yet, and nothing sold or called this month.</p> : data.people.length === 1 && data.teams.length === 0 ? <Own data={data} /> : <Board data={data} />)}
      </QueryState>
    </Panel>
  );
}

const measuresOf = (data: Performance) => MEASURES.filter((one) => (data.deals || (one.value !== 'wonValue' && one.value !== 'dealsWon')) && (data.running || one.value !== 'callsToday'));

function Forecast({ data }: { data: Performance }) {
  if (!data.deals || !data.running) return null;
  const { forecast, wonValue } = data.total;
  return (
    <p className="mt-3 text-sm text-muted-foreground">
      With the open deals of this month, each times its chance, it comes to {formatMoney(forecast)}{wonValue.target ? ` of ${formatMoney(wonValue.target)}` : ''}.
      {data.undated > 0 ? ` ${data.undated} open ${data.undated === 1 ? 'deal has' : 'deals have'} no expected date and ${data.undated === 1 ? 'is' : 'are'} not in it.` : ''}
    </p>
  );
}

function Own({ data }: { data: Performance }) {
  const line = data.people[0]!;
  return (
    <>
      {line.me ? null : <p className="mb-2 text-sm font-medium">{line.name}</p>}
      <Table>
        <TableHeader><TableRow><TableHead>What</TableHead><TableHead className="text-right">So far</TableHead><TableHead className="text-right">Target</TableHead><TableHead>Reached</TableHead></TableRow></TableHeader>
        <TableBody>
          {measuresOf(data).map(({ value, label }) => (
            <TableRow key={value}><TableCell>{label}</TableCell><TableCell className="text-right tabular-nums">{shown(value, line[value].now)}</TableCell><TableCell className="text-right tabular-nums">{line[value].target === null ? '–' : shown(value, line[value].target!)}</TableCell><TableCell><Way against={line[value]} /></TableCell></TableRow>
          ))}
        </TableBody>
      </Table>
      <Forecast data={data} />
    </>
  );
}

function Board({ data }: { data: Performance }) {
  const measures = measuresOf(data);
  const [measure, setMeasure] = useState<Measure>(measures[0]!.value);
  const row = (id: string, name: string, figures: Figures, place?: number, strong = false) => (
    <TableRow key={id}>
      <TableCell className={strong ? 'font-semibold' : undefined}>{place ? `${place}. ` : ''}{name}</TableCell>
      <TableCell className="text-right tabular-nums">{shown(measure, figures[measure].now)}</TableCell>
      <TableCell className="text-right tabular-nums">{figures[measure].target === null ? '–' : shown(measure, figures[measure].target!)}</TableCell>
      <TableCell><Way against={figures[measure]} /></TableCell>
    </TableRow>
  );
  const ranked = [...data.people].sort((a, b) => b[measure].now - a[measure].now || a.name.localeCompare(b.name));
  return (
    <>
      <Chips quiet label="Ranked by" className="mb-3" options={measures} value={measure} onChange={setMeasure} />
      <Table>
        <TableHeader><TableRow><TableHead>Who</TableHead><TableHead className="text-right">So far</TableHead><TableHead className="text-right">Target</TableHead><TableHead>Reached</TableHead></TableRow></TableHeader>
        <TableBody>
          {ranked.map((one, at) => row(one.id, one.me ? `${one.name} (you)` : one.name, one, at + 1))}
          {data.teams.map((one) => row(`team-${one.id}`, `Team ${one.name}`, one, undefined, true))}
          {data.people.length > 1 ? row('total', 'Together', data.total, undefined, true) : null}
        </TableBody>
      </Table>
      <Forecast data={data} />
    </>
  );
}

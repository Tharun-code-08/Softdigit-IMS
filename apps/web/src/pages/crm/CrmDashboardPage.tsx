import { useState } from 'react';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Card } from '@/components/ui/card';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { Chips, Panel } from '@/features/crm/components/bits';
import { SwitchedOff } from '@/features/crm/components/SwitchedOff';
import { useDashboard, useSetup } from '@/features/crm/hooks';
import { DashboardBoxes } from '@/features/crm/reports/DashboardBoxes';
import type { Compared, Dashboard } from '@/features/crm/types';
import { count } from '@/features/crm/words';

const PERIODS = [{ value: '7', label: '7 days' }, { value: '30', label: '30 days' }, { value: '90', label: '90 days' }];

/** How leads come in and what becomes of them, counted over the leads this person may see. */
export function CrmDashboardPage() {
  const [days, setDays] = useState('30');
  const setup = useSetup();
  const off = setup.data?.document.features.dashboard === false;
  const dashboard = useDashboard(Number(days), !off);
  return (
    <AppLayout>
      <PageHeader title="Dashboard" description={`The last ${days} days, over the leads you may see`}><Chips quiet label="Period" options={PERIODS} value={days} onChange={setDays} /></PageHeader>
      {off ? <SwitchedOff what="The dashboard" /> : <QueryState query={dashboard} what="dashboard" rows={8} cols={3} isEmpty={() => false}>{(data) => <Figures data={data} />}</QueryState>}
      {!off && setup.data ? <DashboardBoxes setup={setup.data} /> : null}
    </AppLayout>
  );
}

function against({ now, before }: Compared, days: number): string {
  if (now === before) return `Same as the ${days} days before`;
  return `${Math.abs(now - before)} ${now > before ? 'more' : 'fewer'} than the ${days} days before (${before})`;
}

function hoursText(hours: number | null): string {
  if (hours === null) return '–';
  if (hours < 1) return `${Math.max(1, Math.round(hours * 60))} min`;
  return hours < 48 ? `${hours} hours` : `${Math.round((hours / 24) * 10) / 10} days`;
}

function Figures({ data }: { data: Dashboard }) {
  const { days } = data;
  return (
    <div className="space-y-4">
      <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        <Figure label="New leads" value={data.added.now} note={against(data.added, days)} />
        <Figure label="Became customers" value={data.converted.now} note={against(data.converted, days)} />
        <Figure label="Conversion rate" value={data.conversionRate === null ? '–' : `${data.conversionRate}%`} note={data.conversionRate === null ? 'No leads in this time' : `${data.converted.now} of ${count(data.added.now, 'lead')}`} />
        <Figure label="Time to the first talk" value={hoursText(data.averageHoursToFirstContact)} note="On average, from the enquiry" />
      </div>
      <p className="text-sm text-muted-foreground">How the conversion rate is worked out: of the leads added in the last {days} days, the share that are customers today. Young leads may still become customers, so the rate of a short time is often low.</p>
      <div className="grid gap-4 lg:grid-cols-2">
        <Panel title="All leads by status"><Bars rows={data.statuses.map((one) => ({ key: one.key, name: one.name, value: one.leads }))} /></Panel>
        <Panel title="Work that waits">
          <dl className="grid grid-cols-2 gap-3 text-sm">
            {([['Open leads', data.open], ['Qualified', data.qualified], ['Follow-ups today', data.today], ['Overdue', data.overdue]] as const).map(([label, value]) => <div key={label} className="rounded-lg bg-muted/60 p-3"><dt className="text-muted-foreground">{label}</dt><dd className="text-xl font-semibold tabular-nums">{value}</dd></div>)}
          </dl>
        </Panel>
        <Panel title={`By source, last ${days} days`}><Shares first="Source" rows={data.sources.map((one) => ({ ...one, id: one.key }))} /></Panel>
        <Panel title={`By salesperson, last ${days} days`}><Shares first="Salesperson" rows={data.people.map((one) => ({ ...one, id: one.id ?? 'nobody' }))} /></Panel>
      </div>
    </div>
  );
}

function Figure({ label, value, note }: { label: string; value: string | number; note: string }) {
  return <Card role="group" aria-label={label} className="p-4"><p className="text-sm text-muted-foreground">{label}</p><p className="mt-1 text-2xl font-semibold tabular-nums">{value}</p><p className="mt-1 text-xs text-muted-foreground">{note}</p></Card>;
}

function Bars({ rows }: { rows: { key: string; name: string; value: number }[] }) {
  const most = Math.max(1, ...rows.map((one) => one.value));
  return (
    <ul className="space-y-2.5 text-sm">
      {rows.map((one) => (
        <li key={one.key} className="grid grid-cols-[8rem_minmax(0,1fr)_2.5rem] items-center gap-3">
          <span className="truncate" title={one.name}>{one.name}</span>
          <span aria-hidden="true" className="h-2 rounded-full bg-muted"><span className="block h-2 rounded-full bg-primary" style={{ width: `${(one.value / most) * 100}%` }} /></span>
          <span className="text-right tabular-nums">{one.value}</span>
        </li>
      ))}
    </ul>
  );
}

function Shares({ first, rows }: { first: string; rows: { id: string; name: string; leads: number; converted: number }[] }) {
  if (rows.length === 0) return <p className="text-sm text-muted-foreground">No leads were added in this time.</p>;
  return (
    <Table>
      <TableHeader><TableRow><TableHead>{first}</TableHead><TableHead className="text-right">Leads</TableHead><TableHead className="text-right">Customers</TableHead><TableHead className="text-right">Rate</TableHead></TableRow></TableHeader>
      <TableBody>
        {rows.map((one) => <TableRow key={one.id}><TableCell>{one.name}</TableCell><TableCell className="text-right tabular-nums">{one.leads}</TableCell><TableCell className="text-right tabular-nums">{one.converted}</TableCell><TableCell className="text-right tabular-nums">{one.leads > 0 ? `${Math.round((one.converted / one.leads) * 100)}%` : '–'}</TableCell></TableRow>)}
      </TableBody>
    </Table>
  );
}

export default CrmDashboardPage;

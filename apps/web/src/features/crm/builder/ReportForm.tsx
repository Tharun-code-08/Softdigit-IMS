import { useState } from 'react';
import { toast } from 'sonner';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { getApiErrorMessage } from '@/lib/api-error';
import { Panel } from '../components/bits';
import { useBuilderFields, usePreview, useRecipients, useSaveReport } from './hooks';
import type { BuilderField, ChartKind, Dataset, Definition, Op, Range, SavedReport, Schedule } from './types';
import { WorkedTable } from './WorkedTable';

const ROLES = [
  ['OWNER', 'Owner'], ['ADMIN', 'Admin'], ['INVENTORY_MANAGER', 'Inventory manager'], ['PURCHASE_MANAGER', 'Purchase manager'], ['SALES', 'Sales'],
  ['EMPLOYEE', 'Employee'], ['WAREHOUSE_STAFF', 'Warehouse staff'], ['VIEWER', 'Viewer'], ['SHOP_USER', 'Shop user'], ['ACCOUNTANT', 'Accountant'],
] as const;
const RANGES: { value: Range; label: string }[] = [
  { value: 'all', label: 'All days' }, { value: 'today', label: 'Today' }, { value: 'this_week', label: 'This week' }, { value: 'this_month', label: 'This month' },
  { value: 'last_month', label: 'Last month' }, { value: 'last_90_days', label: 'Last 90 days' }, { value: 'this_year', label: 'This year' },
];
const OPS: { value: Op; label: string }[] = [
  { value: 'is', label: 'is' }, { value: 'is_not', label: 'is not' }, { value: 'contains', label: 'contains' }, { value: 'at_least', label: 'is at least' },
  { value: 'at_most', label: 'is at most' }, { value: 'empty', label: 'is empty' }, { value: 'filled', label: 'is filled' },
];
const CHARTS: { value: ChartKind; label: string }[] = [{ value: 'none', label: 'No chart' }, { value: 'bar', label: 'Bars' }, { value: 'line', label: 'Line' }, { value: 'pie', label: 'Pie' }];
const list = (dataset: Dataset, field: string, ...columns: string[]): Definition => ({ dataset, columns, filters: [], period: { field, range: 'this_month' }, group: null, across: null, measure: { how: 'count', of: null }, chart: 'none' });
const ABOUT: Record<Dataset, string> = { leads: 'Leads', deals: 'Deals', leads_deals: 'Leads with their deals', calls: 'Calls', tasks: 'Tasks', campaigns: 'Campaigns', complaints: 'Complaints' };
const START: Record<Dataset, Definition> = {
  leads_deals: list('leads_deals', 'deal_closed', 'name', 'source', 'deal_title', 'deal_state', 'deal_value'),
  calls: list('calls', 'called', 'called', 'by', 'name', 'outcome'),
  tasks: list('tasks', 'due', 'title', 'assignee', 'due', 'state'),
  campaigns: list('campaigns', 'approved', 'name', 'state', 'sent', 'read', 'answered'),
  complaints: list('complaints', 'added', 'customer', 'text', 'state', 'owner'),
  leads: list('leads', 'added', 'name', 'phone', 'status', 'owner'),
  deals: list('deals', 'added', 'title', 'name', 'stage', 'value'),
};
const NO_SCHEDULE: Schedule = { every: 'week', hour: 9, weekday: 1, monthDay: 1, format: 'xlsx', recipients: [] };

const choices = (fields: BuilderField[]) => fields.map((one) => ({ value: one.key, label: one.label }));
const toggle = (list: string[], value: string, on: boolean) => (on ? [...list, value] : list.filter((one) => one !== value));

function Pick({ label, value, options, onChange, empty }: { label: string; value: string; options: { value: string; label: string }[]; onChange: (value: string) => void; empty?: string }) {
  return (
    <div className="grid gap-1">
      <span className="text-xs text-muted-foreground">{label}</span>
      <ChoiceSelect aria-label={label} className="w-52" value={value} options={options} emptyLabel={empty} onValueChange={onChange} />
    </div>
  );
}

function Tick({ label, checked, onChange }: { label: string; checked: boolean; onChange: (checked: boolean) => void }) {
  return <label className="flex items-center gap-1.5 text-sm"><input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} />{label}</label>;
}

/** Builds or changes one report. Everything offered here is from the server's lists; nothing is typed as a query. */
export function ReportForm({ report, datasets, maySchedule, onDone }: { report: SavedReport | null; datasets: Dataset[]; maySchedule: boolean; onDone: (id?: string) => void }) {
  const [name, setName] = useState(report?.name ?? '');
  const [definition, setDefinition] = useState<Definition>(report?.definition ?? START.leads);
  const [sharedRoles, setSharedRoles] = useState<string[]>(report?.sharedRoles ?? []);
  const [onDashboard, setOnDashboard] = useState(report?.onDashboard ?? false);
  const [schedule, setSchedule] = useState<Schedule | null>(report?.schedule ?? null);
  const fields = useBuilderFields(definition.dataset).data ?? [];
  const people = useRecipients(schedule !== null);
  const preview = usePreview();
  const save = useSaveReport();
  const change = (part: Partial<Definition>) => { preview.reset(); setDefinition((now) => ({ ...now, ...part })); };
  const summary = definition.group !== null;
  const groups = choices(fields.filter((one) => one.groups));
  const figures = choices(fields.filter((one) => one.kind === 'number' && one.adds !== false));
  const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));

  // A column that was switched off since has no tick to take it away with, so it is left out.
  const known = (): Definition => (fields.length ? { ...definition, columns: definition.columns.filter((key) => fields.some((one) => one.key === key)) } : definition);
  const submit = () =>
    save.mutate(
      // A schedule is sent only when this person may set one; otherwise what is there stays.
      { id: report?.id, name: name.trim(), definition: known(), sharedRoles, onDashboard, ...(maySchedule ? { schedule } : {}) },
      { onSuccess: (saved) => { toast.success('Report saved'); onDone(saved.id); }, onError: (error) => failed(error, 'Could not save the report') },
    );

  return (
    <Panel title={report ? 'Change the report' : 'New report'}>
      <div className="space-y-4">
        <div className="flex flex-wrap items-end gap-3">
          <div className="grid gap-1"><Label htmlFor="report-name" className="text-xs text-muted-foreground">Name</Label><Input id="report-name" className="w-72" maxLength={80} value={name} onChange={(e) => setName(e.target.value)} /></div>
          {datasets.length > 1 ? <Pick label="About" value={definition.dataset} options={datasets.map((value) => ({ value, label: ABOUT[value] }))} onChange={(dataset) => { preview.reset(); setDefinition(START[dataset as Dataset]); }} /> : null}
          <Pick label="Which days" value={definition.period.range} options={RANGES} onChange={(range) => change({ period: { ...definition.period, range: range as Range } })} />
          <Pick label="Counted by" value={definition.period.field} options={choices(fields.filter((one) => one.kind === 'date'))} onChange={(field) => change({ period: { ...definition.period, field } })} />
        </div>

        {definition.dataset === 'leads_deals' ? <p className="text-sm text-muted-foreground">One line for each deal beside its lead, and one for a lead without a deal. Group by Source and show the total of Worth won to see what each source brings.</p> : null}

        <fieldset className="space-y-2">
          <legend className="text-sm font-medium">Only those where</legend>
          {definition.filters.map((filter, i) => {
            const set = (part: Partial<typeof filter>) => change({ filters: definition.filters.map((one, at) => (at === i ? { ...one, ...part } : one)) });
            return (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <Pick label={`Field ${i + 1}`} value={filter.field} options={choices(fields)} onChange={(field) => set({ field })} />
                <Pick label={`Test ${i + 1}`} value={filter.op} options={OPS} onChange={(op) => set({ op: op as Op })} />
                {filter.op === 'empty' || filter.op === 'filled' ? null : <Input aria-label={`Value ${i + 1}`} className="w-44" maxLength={100} value={filter.value} onChange={(e) => set({ value: e.target.value })} />}
                <Button type="button" variant="ghost" size="sm" onClick={() => change({ filters: definition.filters.filter((_, at) => at !== i) })}>Remove</Button>
              </div>
            );
          })}
          {definition.filters.length < 8 ? <Button type="button" variant="outline" size="sm" onClick={() => change({ filters: [...definition.filters, { field: fields[0]?.key ?? 'name', op: 'is', value: '' }] })}>Add a condition</Button> : null}
        </fieldset>

        <div className="flex flex-wrap items-end gap-3">
          <Pick label="Group by" value={definition.group ?? ''} empty="No grouping: a list" options={groups}
            onChange={(group) => change(group ? { group, across: definition.across === group ? null : definition.across } : { group: null, across: null, measure: { how: 'count', of: null }, chart: 'none' })} />
          {summary ? (
            <>
              <Pick label="And across" value={definition.across ?? ''} empty="Nothing" options={groups.filter((one) => one.value !== definition.group)} onChange={(across) => change({ across: across || null })} />
              <Pick label="Show" value={definition.measure.how} options={[{ value: 'count', label: 'How many' }, { value: 'sum', label: 'Total of' }, { value: 'average', label: 'Average of' }]}
                onChange={(how) => change({ measure: { how: how as Definition['measure']['how'], of: how === 'count' ? null : (definition.measure.of ?? figures[0]?.value ?? null) } })} />
              {definition.measure.how !== 'count' ? <Pick label="Which figure" value={definition.measure.of ?? ''} options={figures} onChange={(of) => change({ measure: { ...definition.measure, of } })} /> : null}
              <Pick label="Chart" value={definition.chart} options={CHARTS} onChange={(chart) => change({ chart: chart as ChartKind })} />
            </>
          ) : null}
        </div>

        {summary ? null : (
          <fieldset>
            <legend className="mb-1 text-sm font-medium">Columns (up to 12)</legend>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {fields.map((one) => <Tick key={one.key} label={one.label} checked={definition.columns.includes(one.key)} onChange={(on) => change({ columns: toggle(definition.columns, one.key, on).slice(0, 12) })} />)}
            </div>
          </fieldset>
        )}

        <fieldset>
          <legend className="mb-1 text-sm font-medium">Who else may open it</legend>
          <p className="mb-1 text-xs text-muted-foreground">Each person sees only their own leads and the fields their role may see.</p>
          <div className="flex flex-wrap gap-x-4 gap-y-1">{ROLES.map(([role, label]) => <Tick key={role} label={label} checked={sharedRoles.includes(role)} onChange={(on) => setSharedRoles((now) => toggle(now, role, on))} />)}</div>
        </fieldset>
        <Tick label="Show it on the CRM dashboard" checked={onDashboard} onChange={setOnDashboard} />

        {maySchedule ? (
          <fieldset className="space-y-2">
            <legend className="text-sm font-medium">Email it</legend>
            <Tick label="Send it by email" checked={schedule !== null} onChange={(on) => setSchedule(on ? NO_SCHEDULE : null)} />
            {schedule ? (
              <>
                <div className="flex flex-wrap items-end gap-3">
                  <Pick label="How often" value={schedule.every} options={[{ value: 'day', label: 'Every day' }, { value: 'week', label: 'Every week' }, { value: 'month', label: 'Every month' }]} onChange={(every) => setSchedule({ ...schedule, every: every as Schedule['every'] })} />
                  {schedule.every === 'week' ? <Pick label="Day of the week" value={String(schedule.weekday)} options={['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'].map((label, i) => ({ value: String(i + 1), label }))} onChange={(day) => setSchedule({ ...schedule, weekday: Number(day) })} /> : null}
                  {schedule.every === 'month' ? <Pick label="Day of the month" value={String(schedule.monthDay)} options={Array.from({ length: 28 }, (_, i) => ({ value: String(i + 1), label: String(i + 1) }))} onChange={(day) => setSchedule({ ...schedule, monthDay: Number(day) })} /> : null}
                  <Pick label="At" value={String(schedule.hour)} options={Array.from({ length: 24 }, (_, i) => ({ value: String(i), label: `${String(i).padStart(2, '0')}:00` }))} onChange={(hour) => setSchedule({ ...schedule, hour: Number(hour) })} />
                  <Pick label="As" value={schedule.format} options={[{ value: 'xlsx', label: 'Excel' }, { value: 'csv', label: 'CSV' }, { value: 'pdf', label: 'PDF' }]} onChange={(format) => setSchedule({ ...schedule, format: format as Schedule['format'] })} />
                </div>
                <p className="text-xs text-muted-foreground">To whom. Only people who may open the report and export get it, each with their own figures.</p>
                <div className="flex flex-wrap gap-x-4 gap-y-1">{(people.data ?? []).map((one) => <Tick key={one.id} label={one.name} checked={schedule.recipients.includes(one.id)} onChange={(on) => setSchedule({ ...schedule, recipients: toggle(schedule.recipients, one.id, on).slice(0, 20) })} />)}</div>
              </>
            ) : null}
          </fieldset>
        ) : null}

        <div className="flex flex-wrap gap-2">
          <Button type="button" loading={save.isPending} disabled={!name.trim() || (schedule !== null && maySchedule && schedule.recipients.length === 0)} onClick={submit}>Save</Button>
          <Button type="button" variant="outline" loading={preview.isPending} onClick={() => preview.mutate(known(), { onError: (error) => failed(error, 'Could not show the report') })}>Preview</Button>
          <Button type="button" variant="ghost" onClick={() => onDone(report?.id)}>Cancel</Button>
        </div>
        {preview.data ? <WorkedTable worked={preview.data} most={20} /> : null}
      </div>
    </Panel>
  );
}

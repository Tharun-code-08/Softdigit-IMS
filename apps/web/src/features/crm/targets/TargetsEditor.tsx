import { useState } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Table, TableBody, TableCell, TableHead, TableHeader, TableRow } from '@/components/ui/table';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips, Panel } from '../components/bits';
import { monthFromNow, monthName, useSetTargets, useTargets, type Target, type TargetPerson, type Targets } from './hooks';

const COLUMNS: { key: keyof Target; label: string; deals?: boolean }[] = [
  { key: 'wonValue', label: 'Money won', deals: true }, { key: 'dealsWon', label: 'Deals won', deals: true }, { key: 'newLeads', label: 'New leads' }, { key: 'calls', label: 'Calls' }, { key: 'callsADay', label: 'Calls a day' },
];
type Typed = Record<keyof Target, string>;
const typedOf = (target: Target | null): Typed => Object.fromEntries(COLUMNS.map(({ key }) => [key, target?.[key] ? String(target[key]) : ''])) as Typed;
const numbersOf = (typed: Typed) => Object.fromEntries(COLUMNS.map(({ key }) => [key, typed[key].trim() === '' ? null : Number(typed[key])])) as Target;

/** The targets of everybody in one shop for one month, on one screen. Opened by the Reports page for who manages a shop. */
export default function TargetsEditor({ deals }: { deals: boolean }) {
  const access = useCrmAccess();
  const [shopId, setShopId] = useState(access.homeShopId ?? '');
  const [month, setMonth] = useState(() => monthFromNow(0));
  const targets = useTargets(shopId, month);
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center gap-3">
        <Chips quiet label="Month" options={[-1, 0, 1].map((by) => monthFromNow(by)).map((value) => ({ value, label: monthName(value) }))} value={month} onChange={setMonth} />
        {access.shops.length > 1 ? <ChoiceSelect aria-label="Shop" className="w-full sm:w-56" value={shopId} onValueChange={setShopId} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /> : null}
      </div>
      <QueryState query={targets} what="targets" rows={5} cols={5} isEmpty={(data) => data.people.length === 0} empty={<p className="text-sm text-muted-foreground">Nobody works with the leads of this shop yet.</p>}>
        {(data) => <Lines key={`${data.shopId} ${data.month} ${targets.dataUpdatedAt}`} data={data} deals={deals} />}
      </QueryState>
    </div>
  );
}

function Lines({ data, deals }: { data: Targets; deals: boolean }) {
  const save = useSetTargets();
  const [typed, setTyped] = useState<Record<string, Typed>>(() => Object.fromEntries(data.people.map((one) => [one.id, typedOf(one.target)])));
  const [problem, setProblem] = useState('');
  const columns = COLUMNS.filter((one) => deals || !one.deals);
  const changed = data.people.filter((one) => JSON.stringify(typed[one.id]) !== JSON.stringify(typedOf(one.target)));
  const before = data.people.filter((one) => one.before);
  const set = (id: string, key: keyof Target, value: string) => setTyped((now) => ({ ...now, [id]: { ...now[id]!, [key]: value } }));
  /** Only what is still empty, so that nothing typed is lost. */
  const copy = () => setTyped((now) => Object.fromEntries(data.people.map((one) => {
    const old = typedOf(one.before);
    return [one.id, Object.fromEntries(COLUMNS.map(({ key }) => [key, now[one.id]![key] || old[key]])) as Typed];
  })));
  const submit = () => {
    const wrong = changed.find((one) => Object.entries(numbersOf(typed[one.id]!)).some(([key, value]) => value !== null && (!Number.isFinite(value) || value < 0 || (key !== 'wonValue' && !Number.isInteger(value)))));
    setProblem(wrong ? `Type whole numbers for ${wrong.name}` : '');
    if (wrong) return;
    save.mutate({ shopId: data.shopId, month: data.month, people: changed.map((one) => ({ userId: one.id, ...numbersOf(typed[one.id]!) })) }, {
      onSuccess: () => toast.success('Targets saved'),
      onError: (error) => setProblem(getApiErrorMessage(error, 'Could not save the targets')),
    });
  };
  /** What the whole shop is to reach: the sum of its people. */
  const sum = (key: keyof Target) => data.people.reduce((all, one) => all + (Number(typed[one.id]![key]) || 0), 0);
  const cell = (person: TargetPerson, { key, label }: (typeof COLUMNS)[number]) => (
    <TableCell key={key}><Input type="number" min={0} inputMode="numeric" aria-label={`${label} of ${person.name}`} className="w-28" value={typed[person.id]![key]} onChange={(event) => set(person.id, key, event.target.value)} /></TableCell>
  );
  return (
    <Panel title={`Targets for ${monthName(data.month)}`} action={before.length > 0 ? <Button type="button" size="sm" variant="outline" onClick={copy}>Copy last month</Button> : undefined}>
      <p className="mb-3 text-sm text-muted-foreground">Leave a box empty for no target. A team's target is the sum of its people. Everyone sees their own target on the dashboard.</p>
      <div className="overflow-x-auto">
        <Table>
          <TableHeader><TableRow><TableHead>Person</TableHead>{columns.map((one) => <TableHead key={one.key}>{one.label}</TableHead>)}</TableRow></TableHeader>
          <TableBody>
            {data.people.map((person) => <TableRow key={person.id}><TableCell className="font-medium">{person.name}</TableCell>{columns.map((column) => cell(person, column))}</TableRow>)}
            {data.people.length > 1 ? <TableRow><TableCell className="font-semibold">Together</TableCell>{columns.map(({ key }) => <TableCell key={key} className="tabular-nums">{sum(key).toLocaleString('en-IN')}</TableCell>)}</TableRow> : null}
          </TableBody>
        </Table>
      </div>
      <FormErrorBanner message={problem} />
      <Button type="button" className="mt-3" loading={save.isPending} disabled={changed.length === 0} onClick={submit}>Save targets</Button>
    </Panel>
  );
}

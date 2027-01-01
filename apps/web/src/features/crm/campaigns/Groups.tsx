import { useState, type FormEvent } from 'react';
import { toast } from 'sonner';
import { QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { useConfirm } from '@/hooks/use-confirm';
import { getApiErrorMessage } from '@/lib/api-error';
import { useCrmAccess } from '../access';
import { Chips, Notice, Panel } from '../components/bits';
import { useSetup } from '../hooks';
import type { SetupDocument } from '../types';
import { TEMPERATURES } from '../words';
import { useChoices, useCount, useRemoveSegment, useSaveSegment, useSegments } from './hooks';
import type { Choices, Condition, Definition, LeadCondition, Segment } from './types';
import { conditionInWords, leadConditionInWords, splitWords, whyWithout } from './words';

const KINDS: { value: Condition['kind']; label: string }[] = [
  { value: 'bought', label: 'What they bought' }, { value: 'spent', label: 'How much they bought for' }, { value: 'city', label: 'City' },
  { value: 'group', label: 'Customer group' }, { value: 'points', label: 'Points of their lead' }, { value: 'field', label: 'A field of the customer' },
];
const FRESH: Record<Condition['kind'], (choices: Choices) => Condition> = {
  bought: () => ({ kind: 'bought', category: '', days: 180, not: false }),
  spent: () => ({ kind: 'spent', atLeast: 100_000, days: 365 }),
  city: () => ({ kind: 'city', anyOf: [] }),
  group: (choices) => ({ kind: 'group', ids: choices.groups.slice(0, 1).map((one) => one.id) }),
  points: () => ({ kind: 'points', atLeast: 60 }),
  field: (choices) => ({ kind: 'field', key: choices.fields[0]?.key ?? '', anyOf: [] }),
};
const LEAD_KINDS: { value: LeadCondition['kind']; label: string }[] = [
  { value: 'source', label: 'Where they came from' }, { value: 'status', label: 'Status' }, { value: 'temperature', label: 'Hot, Warm or Cold' }, { value: 'city', label: 'City' }, { value: 'label', label: 'Label' }, { value: 'added', label: 'When they were added' },
];
const FRESH_LEAD: Record<LeadCondition['kind'], LeadCondition> = {
  source: { kind: 'source', anyOf: [] }, status: { kind: 'status', anyOf: [] }, temperature: { kind: 'temperature', anyOf: [] }, city: { kind: 'city', anyOf: [] }, label: { kind: 'label', anyOf: [] }, added: { kind: 'added', days: 30, not: true },
};
/** Something typed half is not sent: the server would refuse it. */
const filled = (one: Condition | LeadCondition) => ('anyOf' in one ? one.anyOf.length > 0 : 'ids' in one ? one.ids.length > 0 : 'days' in one ? one.days > 0 : true);
const NO_CHOICES: Choices = { categories: [], groups: [], fields: [] };
const whole = (text: string) => Math.max(0, Math.round(Number(text) || 0));

/** Groups of customers, each only a description: who is in one is worked out every time. */
export default function Groups() {
  const list = useSegments();
  const access = useCrmAccess();
  const remove = useRemoveSegment();
  const { confirm, confirmDialog } = useConfirm();
  /** null: looking; 'new' or a group: writing that one. */
  const [editing, setEditing] = useState<'new' | Segment | null>(null);
  const drop = async (group: Segment) => {
    if (!(await confirm({ title: `Delete ${group.name}?`, description: 'Customers stay as they are. Campaigns that were sent keep their list.', confirmLabel: 'Delete', variant: 'destructive' }))) return;
    remove.mutate(group.id, { onError: (error) => toast.error(getApiErrorMessage(error, 'Could not delete it')) });
  };
  if (editing) return <GroupForm group={editing === 'new' ? null : editing} onDone={() => setEditing(null)} />;
  return (
    <div className="space-y-4">
      <Button type="button" size="sm" onClick={() => setEditing('new')}>New group</Button>
      <QueryState query={list} what="groups" rows={3} cols={2} isEmpty={(data) => data.length === 0} empty={<p className="text-sm text-muted-foreground">No group yet. For example: bought in the last year, but not in the last 90 days.</p>}>
        {(data) => (
          <ul className="space-y-3">
            {data.map((group) => (
              <li key={group.id} className="rounded-xl border border-border bg-card p-4 text-sm">
                <div className="flex flex-wrap items-center gap-2">
                  <h2 className="font-semibold">{group.name}</h2>
                  {access.shops.length > 1 ? <span className="text-muted-foreground">{access.shops.find((shop) => shop.id === group.shopId)?.name}</span> : null}
                  <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Change ${group.name}`} onClick={() => setEditing(group)}>Change</Button>
                  <Button type="button" size="sm" variant="ghost" aria-label={`Delete ${group.name}`} onClick={() => void drop(group)}>Delete</Button>
                </div>
                <Described group={group} />
              </li>
            ))}
          </ul>
        )}
      </QueryState>
      {confirmDialog}
    </div>
  );
}

function Described({ group }: { group: Segment }) {
  const { definition } = group;
  const setup = useSetup().data?.document;
  const choices = useChoices(!definition.of && definition.all.some((one) => one.kind === 'group' || one.kind === 'field') ? group.shopId : '');
  const lines = definition.of ? ['Open leads', ...definition.all.map((one) => leadConditionInWords(one, setup))] : definition.all.map((one) => conditionInWords(one, choices.data));
  return <ul className="mt-1 list-disc pl-5 text-muted-foreground">{lines.map((line, at) => <li key={at}>{line}</li>)}</ul>;
}

function GroupForm({ group, onDone }: { group: Segment | null; onDone: () => void }) {
  const access = useCrmAccess();
  const save = useSaveSegment();
  const count = useCount();
  const [name, setName] = useState(group?.name ?? '');
  const [shopId, setShopId] = useState(group?.shopId ?? access.homeShopId ?? '');
  const setup = useSetup().data?.document;
  const [leads, setLeads] = useState(group?.definition.of === 'leads');
  const [all, setAll] = useState<Condition[]>(group && !group.definition.of ? group.definition.all : [FRESH.bought(NO_CHOICES)]);
  const [ofLeads, setOfLeads] = useState<LeadCondition[]>(group?.definition.of ? group.definition.all : []);
  const definition: Definition = leads ? { of: 'leads', all: ofLeads } : { all };
  const choices = useChoices(shopId).data ?? NO_CHOICES;
  const change = (next: Condition[]) => { setAll(next); count.reset(); };
  const put = (at: number, one: Condition) => change(all.map((old, i) => (i === at ? one : old)));
  const kinds = KINDS.filter(({ value }) => (value !== 'group' || choices.groups.length > 0) && (value !== 'field' || choices.fields.length > 0));
  const ready = leads ? ofLeads.every(filled) : all.length > 0 && all.every(filled);
  const failed = (error: unknown, fallback: string) => toast.error(getApiErrorMessage(error, fallback));
  const send = (event: FormEvent) => {
    event.preventDefault();
    save.mutate({ id: group?.id, name: name.trim(), shopId, definition }, { onSuccess: () => { toast.success('Saved'); onDone(); }, onError: (error) => failed(error, 'Could not save the group') });
  };
  return (
    <Panel title={group ? 'Change the group' : 'New group'} className="max-w-2xl">
      <form className="space-y-4" onSubmit={send}>
        <label className="block text-sm font-medium"><span className="mb-1 block">Name</span><Input maxLength={80} value={name} placeholder="Not seen for 90 days" onChange={(event) => setName(event.target.value)} /></label>
        {!group && access.shops.length > 1 ? <div className="text-sm font-medium"><span className="mb-1 block">Shop</span><ChoiceSelect aria-label="Shop" className="w-full sm:w-56" value={shopId} onValueChange={(next) => { setShopId(next); count.reset(); }} options={access.shops.map((one) => ({ value: one.id, label: one.name }))} /></div> : null}
        {setup?.features.leadCampaigns && !group ? <Chips label="Who is in it" options={[{ value: 'customers', label: 'Customers' }, { value: 'leads', label: 'Open leads' }]} value={leads ? 'leads' : 'customers'} onChange={(value) => { setLeads(value === 'leads'); count.reset(); }} /> : null}
        {leads ? <LeadConditions all={ofLeads} setup={setup} onChange={(next) => { setOfLeads(next); count.reset(); }} /> : <fieldset className="space-y-3">
          <legend className="mb-2 text-sm font-medium">A customer belongs to it when all of this is true</legend>
          {all.map((one, at) => (
            <div key={at} className="space-y-2 rounded-xl border border-border p-4">
              <div className="flex flex-wrap items-center gap-2">
                <ChoiceSelect className="w-full sm:w-56" aria-label={`Kind of condition ${at + 1}`} value={one.kind} onValueChange={(kind) => put(at, FRESH[kind as Condition['kind']](choices))} options={kinds} />
                {all.length > 1 ? <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Remove condition ${at + 1}`} onClick={() => change(all.filter((_, i) => i !== at))}>Remove</Button> : null}
              </div>
              <ConditionFields n={at + 1} one={one} choices={choices} onChange={(next) => put(at, next)} />
            </div>
          ))}
          {all.length < 10 ? <Button type="button" size="sm" variant="outline" onClick={() => change([...all, FRESH.bought(choices)])}>Add a condition</Button> : null}
        </fieldset>}
        {count.data ? (
          <Notice title={`${count.data.customers} ${leads ? 'open leads' : 'customers'}, ${count.data.people} may be written to on WhatsApp`}>
            {whyWithout(count.data).map((why) => <p key={why}>{why}</p>)}
            {count.data.first.length > 0 ? <p className="text-muted-foreground">For example: {count.data.first.join(', ')}</p> : null}
          </Notice>
        ) : null}
        <div className="flex flex-wrap gap-2">
          <Button type="submit" loading={save.isPending} disabled={!name.trim() || !shopId || !ready}>Save</Button>
          <Button type="button" variant="outline" loading={count.isPending} disabled={!shopId || !ready} onClick={() => count.mutate({ shopId, definition }, { onError: (error) => failed(error, 'Could not count them') })}>Count them</Button>
          <Button type="button" variant="ghost" onClick={onDone}>Cancel</Button>
        </div>
      </form>
    </Panel>
  );
}

/** What an open lead has to be to belong to the group. Without a condition it is every open lead of the shop. */
function LeadConditions({ all, setup, onChange }: { all: LeadCondition[]; setup: SetupDocument | undefined; onChange: (all: LeadCondition[]) => void }) {
  const put = (at: number, one: LeadCondition) => onChange(all.map((old, i) => (i === at ? one : old)));
  const pick = (n: number, one: Extract<LeadCondition, { anyOf: string[] }>, label: string, options: { value: string; label: string }[]) => (
    <ChoiceSelect className="w-full sm:w-56" aria-label={`${label}, condition ${n}`} value={one.anyOf[0] ?? ''} emptyLabel="Choose…" onValueChange={(value) => put(n - 1, { ...one, anyOf: value ? [value] : [] } as LeadCondition)} options={options} />
  );
  return (
    <fieldset className="space-y-3">
      <legend className="mb-2 text-sm font-medium">{all.length === 0 ? 'Every open lead of the shop belongs to it' : 'An open lead belongs to it when all of this is true'}</legend>
      {all.map((one, at) => (
        <div key={at} className="space-y-2 rounded-xl border border-border p-4">
          <div className="flex flex-wrap items-center gap-2">
            <ChoiceSelect className="w-full sm:w-56" aria-label={`Kind of condition ${at + 1}`} value={one.kind} onValueChange={(kind) => put(at, FRESH_LEAD[kind as LeadCondition['kind']])} options={LEAD_KINDS.filter(({ value }) => value !== 'temperature' || setup?.features.aiScore)} />
            <Button type="button" size="sm" variant="ghost" className="ml-auto" aria-label={`Remove condition ${at + 1}`} onClick={() => onChange(all.filter((_, i) => i !== at))}>Remove</Button>
          </div>
          {one.kind === 'source' ? pick(at + 1, one, 'Source', (setup?.sources ?? []).map((each) => ({ value: each.key, label: each.name })))
            : one.kind === 'status' ? pick(at + 1, one, 'Status', (setup?.statuses ?? []).filter((each) => each.kind !== 'CLOSED' && each.kind !== 'CONVERTED').map((each) => ({ value: each.key, label: each.name })))
              : one.kind === 'temperature' ? pick(at + 1, one, 'Temperature', TEMPERATURES.map((each) => ({ value: each.value, label: each.label })))
                : one.kind === 'added' ? (
                  <div className="flex flex-wrap items-center gap-2 text-sm">
                    <ChoiceSelect className="w-full sm:w-40" aria-label={`Before or since, condition ${at + 1}`} value={one.not ? 'before' : 'since'} onValueChange={(value) => put(at, { ...one, not: value === 'before' })} options={[{ value: 'since', label: 'In the last' }, { value: 'before', label: 'More than' }]} />
                    <Input type="number" min={1} max={3650} className="w-24" aria-label={`Days, condition ${at + 1}`} value={one.days || ''} onChange={(event) => put(at, { ...one, days: Math.min(3650, whole(event.target.value)) })} /> days{one.not ? ' ago' : ''}
                  </div>
                ) : <Words label={`${one.kind === 'city' ? 'Cities' : 'Labels'}, condition ${at + 1}`} words={one.anyOf} onChange={(anyOf) => put(at, { ...one, anyOf })} />}
        </div>
      ))}
      {all.length < 10 ? <Button type="button" size="sm" variant="outline" onClick={() => onChange([...all, FRESH_LEAD.source])}>Add a condition</Button> : null}
    </fieldset>
  );
}

function ConditionFields({ n, one, choices, onChange }: { n: number; one: Condition; choices: Choices; onChange: (next: Condition) => void }) {
  const days = 'days' in one ? <label className="flex items-center gap-2 text-sm">in the last <Input type="number" min={1} max={3650} className="w-24" aria-label={`Days, condition ${n}`} value={one.days || ''} onChange={(event) => onChange({ ...one, days: Math.min(3650, whole(event.target.value)) })} /> days</label> : null;
  switch (one.kind) {
    case 'bought':
      return (
        <div className="flex flex-wrap items-center gap-2">
          <ChoiceSelect className="w-full sm:w-40" aria-label={`Bought or not, condition ${n}`} value={one.not ? 'not' : 'yes'} onValueChange={(value) => onChange({ ...one, not: value === 'not' })} options={[{ value: 'yes', label: 'Bought' }, { value: 'not', label: 'Did not buy' }]} />
          <ChoiceSelect className="w-full sm:w-56" aria-label={`Category, condition ${n}`} value={one.category || 'any'} onValueChange={(value) => onChange({ ...one, category: value === 'any' ? '' : value })} options={[{ value: 'any', label: 'anything' }, ...choices.categories.filter((category) => category !== 'any').map((category) => ({ value: category, label: category }))]} />
          {days}
        </div>
      );
    case 'spent':
      return <div className="flex flex-wrap items-center gap-2"><label className="flex items-center gap-2 text-sm">₹ <Input type="number" min={1} className="w-36" aria-label={`Amount, condition ${n}`} value={one.atLeast || ''} onChange={(event) => onChange({ ...one, atLeast: whole(event.target.value) })} /> or more</label>{days}</div>;
    case 'points':
      return <label className="flex items-center gap-2 text-sm"><Input type="number" className="w-24" aria-label={`Points, condition ${n}`} value={one.atLeast} onChange={(event) => onChange({ ...one, atLeast: Math.max(-1000, Math.min(1000, Math.round(Number(event.target.value) || 0))) })} /> points or more</label>;
    case 'group':
      return <ChoiceSelect className="w-full sm:w-56" aria-label={`Customer group, condition ${n}`} value={one.ids[0] ?? ''} onValueChange={(id) => onChange({ ...one, ids: [id] })} options={choices.groups.map((group) => ({ value: group.id, label: group.name }))} />;
    case 'city':
      return <Words label={`Cities, condition ${n}`} words={one.anyOf} onChange={(anyOf) => onChange({ ...one, anyOf })} />;
    case 'field':
      return (
        <div className="flex flex-wrap items-center gap-2">
          <ChoiceSelect className="w-full sm:w-56" aria-label={`Field, condition ${n}`} value={one.key} onValueChange={(key) => onChange({ ...one, key })} options={choices.fields.map((field) => ({ value: field.key, label: field.name }))} />
          <Words label={`Values, condition ${n}`} words={one.anyOf} onChange={(anyOf) => onChange({ ...one, anyOf })} />
        </div>
      );
  }
}

/** Kept as typed, so that a comma does not vanish while somebody writes. */
function Words({ label, words, onChange }: { label: string; words: string[]; onChange: (words: string[]) => void }) {
  const [text, setText] = useState(words.join(', '));
  return <Input aria-label={label} value={text} placeholder="One or more, with commas" onChange={(event) => { setText(event.target.value); onChange(splitWords(event.target.value).slice(0, 30)); }} />;
}

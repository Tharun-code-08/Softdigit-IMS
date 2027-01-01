import { useId, useState, type FormEvent } from 'react';
import { CheckList } from '@/components/shared/check-list';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { ArrowDown, ArrowUp, Plus, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { Notice } from '../components/bits';
import { REPORT_NAMES, reportName } from '../reports/names';
import type { AiSignal, FieldType, LoyaltyRule, Named, ReportKey, Scoring, SetupField, SetupQuestion, SetupRule, SetupSource, SetupStatus } from '../types';
import { AI_SIGNALS } from '../words';
import { MOST_FIELDS, moved, newKey, wordsOf } from './draft';

type Editor<T> = { value: T; onChange: (value: T) => void };
export const replace = <T,>(list: readonly T[], at: number, change: Partial<T>): T[] => list.map((one, i) => (i === at ? { ...one, ...change } : one));

export function Order({ name, at, last, onMove }: { name: string; at: number; last: number; onMove: (by: -1 | 1) => void }) {
  return (
    <span className="flex shrink-0">
      <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name} up`} disabled={at === 0} onClick={() => onMove(-1)}><ArrowUp aria-hidden="true" /></Button>
      <Button type="button" variant="ghost" size="icon" aria-label={`Move ${name} down`} disabled={at === last} onClick={() => onMove(1)}><ArrowDown aria-hidden="true" /></Button>
    </span>
  );
}

export function AddByName({ label, button, disabled, onAdd }: { label: string; button: string; disabled?: boolean; onAdd: (name: string) => void }) {
  const id = useId();
  const [name, setName] = useState('');
  const add = (event: FormEvent) => {
    event.preventDefault();
    if (!name.trim()) return;
    onAdd(name.trim());
    setName('');
  };
  return (
    <form onSubmit={add} className="mt-3 flex flex-wrap items-end gap-2 border-t border-border pt-3">
      <div className="min-w-48 flex-1 space-y-1.5"><Label htmlFor={id}>{label}</Label><Input id={id} value={name} maxLength={60} disabled={disabled} onChange={(e) => setName(e.target.value)} /></div>
      <Button type="submit" variant="outline" disabled={disabled || !name.trim()}><Plus aria-hidden="true" /> {button}</Button>
    </form>
  );
}

export function StatusesEditor({ value, onChange }: Editor<SetupStatus[]>) {
  return (
    <ol className="space-y-2">
      {value.map((one, i) => (
        <li key={one.key} className="flex items-center gap-2">
          <Input aria-label={`Name of status ${i + 1}`} className="max-w-xs" value={one.name} maxLength={60} onChange={(e) => onChange(replace(value, i, { name: e.target.value }))} />
          <Order name={one.name || `status ${i + 1}`} at={i} last={value.length - 1} onMove={(by) => onChange(moved(value, i, by))} />
          <span className="text-xs text-muted-foreground">{one.active ? (one.kind === 'CLOSED' ? 'closes the lead' : '') : 'off'}</span>
        </li>
      ))}
    </ol>
  );
}

export function SourcesEditor({ value, onChange }: Editor<SetupSource[]>) {
  return (
    <>
      <ul className="space-y-2">
        {value.map((one, i) => (
          <li key={one.key} className="flex items-center gap-3">
            <Input aria-label={`Name of source ${i + 1}`} className="max-w-xs" value={one.name} maxLength={60} onChange={(e) => onChange(replace(value, i, { name: e.target.value }))} />
            <Switch aria-label={`${one.name} is on`} checked={one.active} onCheckedChange={(active) => onChange(replace(value, i, { active }))} />
          </li>
        ))}
      </ul>
      <AddByName label="New source" button="Add source" disabled={value.length >= 40} onAdd={(name) => onChange([...value, { key: newKey(name, value.map((one) => one.key), 'source'), name, active: true }])} />
    </>
  );
}

const TYPES: { value: FieldType; label: string }[] = [
  { value: 'text', label: 'Text' }, { value: 'number', label: 'Number' }, { value: 'date', label: 'Date' }, { value: 'yes_no', label: 'Yes or no' }, { value: 'choice', label: 'One of a list' },
  { value: 'money', label: 'Amount of money' }, { value: 'phone', label: 'Phone number' }, { value: 'email', label: 'Email address' }, { value: 'link', label: 'Web address' }, { value: 'calculated', label: 'Worked out' },
  { value: 'person', label: 'Team member' }, { value: 'product', label: 'Product' }, { value: 'file', label: 'File of the lead' },
];

/** `live`: keys that are published. Their type stays, because leads hold answers of it. */
export function FieldsEditor({ value, onChange, live, questionKeys, plain }: Editor<SetupField[]> & { live: readonly string[]; questionKeys: readonly string[]; /** Without the kinds that only a lead has. */ plain?: boolean }) {
  const types = plain ? TYPES.slice(0, 9) : TYPES;
  return (
    <>
      {value.length === 0 ? <p className="text-sm text-muted-foreground">No fields of your own yet.</p> : null}
      <ul className="space-y-3">
        {value.map((one, i) => (
          <li key={one.key} className="space-y-2 rounded-lg border border-border p-3">
            <div className="flex flex-wrap items-center gap-3">
              <Input aria-label={`Name of field ${i + 1}`} className="max-w-xs" value={one.label} maxLength={60} onChange={(e) => onChange(replace(value, i, { label: e.target.value }))} />
              <ChoiceSelect aria-label={`Kind of ${one.label || `field ${i + 1}`}`} className="w-40" value={one.type} disabled={live.includes(one.key)} onValueChange={(type) => onChange(replace(value, i, { type: type as FieldType }))} options={types} />
              <Switch aria-label={`${one.label} is on`} checked={one.active} onCheckedChange={(active) => onChange(replace(value, i, { active }))} />
              {live.includes(one.key) ? null : <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${one.label}`} onClick={() => onChange(value.filter((other) => other.key !== one.key))}><Trash2 aria-hidden="true" /></Button>}
            </div>
            {one.type === 'calculated' ? <Input aria-label={`Formula of ${one.label}`} value={one.formula ?? ''} maxLength={200} placeholder="budget - cost" onChange={(e) => onChange(replace(value, i, { formula: e.target.value }))} /> : null}
            {one.type === 'calculated' ? <p className="text-xs text-muted-foreground">Use + - * / and brackets, with these names: {['budget', ...value.filter((other) => other.type === 'number' || other.type === 'money').map((other) => other.key)].join(', ')}.</p> : null}
            {one.type === 'choice' ? <WordsField label="Choices, with a comma between them" value={one.choices} onChange={(choices) => onChange(replace(value, i, { choices }))} /> : null}
          </li>
        ))}
      </ul>
      <AddByName label="New field" button="Add field" disabled={value.length >= MOST_FIELDS} onAdd={(label) => onChange([...value, { key: newKey(label, [...value.map((one) => one.key), ...questionKeys], 'field'), label, type: 'text', choices: [], active: true }])} />
      {value.length >= MOST_FIELDS ? <p className="mt-2 text-xs text-muted-foreground">You have {value.length} fields. Ask SoftDigit for more.</p> : null}
    </>
  );
}

/** A list of words typed with commas. The text stays as typed, so a comma at its end is not eaten. */
function WordsField({ label, value, onChange, placeholder }: { label: string; value: string[]; onChange: (value: string[]) => void; placeholder?: string }) {
  const id = useId();
  const [text, setText] = useState(value.join(', '));
  return <div className="space-y-1.5"><Label htmlFor={id}>{label}</Label><Input id={id} value={text} placeholder={placeholder} onChange={(e) => { setText(e.target.value); onChange(wordsOf(e.target.value)); }} /></div>;
}

export function QuestionsEditor({ value, onChange }: Editor<SetupQuestion[]>) {
  return (
    <ul className="space-y-3 text-sm">
      {value.map((one, i) => (
        <li key={one.key} className="flex items-center gap-3">
          <Switch aria-label={`${one.label} is needed`} checked={one.needed} disabled={one.key === 'need'} onCheckedChange={(needed) => onChange(replace(value, i, { needed }))} />
          <span>{one.label}{one.key === 'need' ? <span className="text-muted-foreground"> (always needed)</span> : null}</span>
        </li>
      ))}
    </ul>
  );
}

export function ScoringEditor({ value, onChange }: { value: Scoring; onChange: (value: Scoring) => void }) {
  const id = useId();
  // An emptied box is not a zero: it stays empty, and the save says so.
  const read = (text: string) => (text.trim() === '' ? Number.NaN : Number(text));
  const box = (key: string, label: string, number: number, set: (to: number) => void) => (
    <div key={key} className="flex items-center justify-between gap-3">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      <Input id={`${id}-${key}`} type="number" inputMode="numeric" className="w-24 shrink-0" value={Number.isNaN(number) ? '' : number} onChange={(e) => set(read(e.target.value))} />
    </div>
  );
  return (
    <div className="grid max-w-xl gap-2 text-sm">
      {(Object.keys(AI_SIGNALS) as AiSignal[]).map((signal) => box(signal, AI_SIGNALS[signal], value.points[signal], (to) => onChange({ ...value, points: { ...value.points, [signal]: to } })))}
      <hr className="my-1 border-border" />
      {box('hotFrom', 'Hot from', value.hotFrom, (hotFrom) => onChange({ ...value, hotFrom }))}
      {box('warmFrom', 'Warm from', value.warmFrom, (warmFrom) => onChange({ ...value, warmFrom }))}
      <p className="text-muted-foreground">Below the Warm line a lead is Cold.</p>
    </div>
  );
}

export function RulesEditor({ value, onChange, shops, sources, people }: Editor<SetupRule[]> & { shops: Named[]; sources: SetupSource[]; people: Named[] }) {
  // The text boxes of a rule must move and go with it, so each rule keeps an id of its own while the page is open.
  const [ids, setIds] = useState(() => value.map((_, i) => i));
  const [next, setNext] = useState(value.length);
  const change = (at: number, part: Partial<SetupRule>) => onChange(replace(value, at, part));
  const names = (list: Named[]) => list.map((one) => ({ value: one.id, label: one.name }));
  return (
    <>
      {value.length === 0 ? <p className="text-sm text-muted-foreground">No rules yet. New leads wait under Unassigned.</p> : null}
      <ol className="space-y-3">
        {value.map((rule, i) => {
          const gone = people.length > 0 ? rule.userIds.filter((userId) => !people.some((one) => one.id === userId)) : [];
          return (
            <li key={ids[i]} className="rounded-lg border border-border p-3">
              <div className="mb-3 flex items-center justify-between gap-2">
                <h3 className="text-sm font-semibold">Rule {i + 1}</h3>
                <span className="flex">
                  <Order name={`rule ${i + 1}`} at={i} last={value.length - 1} onMove={(by) => { onChange(moved(value, i, by)); setIds(moved(ids, i, by)); }} />
                  <Button type="button" variant="ghost" size="icon" aria-label={`Remove rule ${i + 1}`} onClick={() => { onChange(value.filter((_, at) => at !== i)); setIds(ids.filter((_, at) => at !== i)); }}><Trash2 aria-hidden="true" /></Button>
                </span>
              </div>
              <div className="grid gap-3 md:grid-cols-2">
                <div className="space-y-3">
                  {shops.length > 1 ? <CheckList label={`Rule ${i + 1} shops`} caption="Shop is (none ticked: any)" options={names(shops)} chosen={rule.shopIds} onChange={(shopIds) => change(i, { shopIds })} /> : null}
                  <CheckList label={`Rule ${i + 1} sources`} caption="Source is (none ticked: any)" options={sources.filter((one) => one.active || rule.sources?.includes(one.key)).map((one) => ({ value: one.key, label: one.name }))} chosen={rule.sources ?? []} onChange={(chosen) => change(i, { sources: chosen })} />
                  <WordsField label="City is" value={rule.cities} placeholder="Any city. Example: Madurai, Trichy" onChange={(cities) => change(i, { cities })} />
                  <WordsField label="Product group is" value={rule.productGroups} placeholder="Any product. Example: Furniture" onChange={(productGroups) => change(i, { productGroups })} />
                </div>
                <div className="space-y-2">
                  <CheckList label={`Rule ${i + 1} people`} caption="Give to, in turn" options={names(people)} chosen={rule.userIds} onChange={(userIds) => change(i, { userIds: [...userIds, ...gone] })} />
                  {gone.length > 0 ? <Notice warn>{gone.length === 1 ? 'One person' : `${gone.length} people`} of this rule can no longer work leads. <Button type="button" size="sm" variant="outline" className="mt-2" onClick={() => change(i, { userIds: rule.userIds.filter((userId) => !gone.includes(userId)) })}>Take them out</Button></Notice> : null}
                </div>
              </div>
            </li>
          );
        })}
      </ol>
      <p className="mt-3 text-sm text-muted-foreground">Nothing fits: the lead waits under Unassigned, where the managers see it.</p>
      <Button type="button" variant="outline" className="mt-3" onClick={() => { onChange([...value, { shopIds: [], cities: [], productGroups: [], userIds: [] }]); setIds([...ids, next]); setNext(next + 1); }}><Plus aria-hidden="true" /> Add a rule</Button>
    </>
  );
}

const ENDS = [6, 12, 18, 24, 36];
/** What a customer gets points for. */
export function LoyaltyEditor({ value, onChange }: Editor<LoyaltyRule>) {
  const id = useId();
  const number = (key: 'pointsPer100' | 'referralPoints', label: string) => (
    <div className="flex items-center justify-between gap-3">
      <label htmlFor={`${id}-${key}`}>{label}</label>
      {/* An emptied box is not a zero: it stays empty, and the save says so. */}
      <Input id={`${id}-${key}`} type="number" inputMode="numeric" min={0} className="w-24 shrink-0" value={Number.isNaN(value[key]) ? '' : value[key]} onChange={(e) => onChange({ ...value, [key]: e.target.value.trim() === '' ? Number.NaN : Number(e.target.value) })} />
    </div>
  );
  return (
    <div className="grid max-w-xl gap-2 text-sm">
      {number('pointsPer100', 'Points for each 100 of a sale')}
      {number('referralPoints', 'Points for a customer who sent somebody, once that person buys')}
      <div className="flex items-center justify-between gap-3">
        <label htmlFor={`${id}-from`}>Sales count from</label>
        <Input id={`${id}-from`} type="date" className="w-44 shrink-0" value={value.startsOn ?? ''} onChange={(e) => onChange({ ...value, startsOn: e.target.value || null })} />
      </div>
      <div className="flex items-center justify-between gap-3">
        <span>Points end</span>
        <ChoiceSelect aria-label="Points end" className="w-44" value={value.expiryMonths ? String(value.expiryMonths) : ''} emptyLabel="never" onValueChange={(months) => onChange({ ...value, expiryMonths: months ? Number(months) : null })} options={[...new Set([...ENDS, ...(value.expiryMonths ? [value.expiryMonths] : [])])].sort((a, b) => a - b).map((months) => ({ value: String(months), label: `after ${months} months` }))} />
      </div>
      <p className="text-muted-foreground">A change counts for new sales. Points that customers have already stay as they were counted.</p>
    </div>
  );
}

/** Which reports are boxes on the dashboard, and in which order. */
export function BoxesEditor({ value, onChange }: Editor<ReportKey[]>) {
  const rows = [...value, ...REPORT_NAMES.map((one) => one.key).filter((key) => !value.includes(key))];
  return (
    <ul className="space-y-2">
      {rows.map((key) => {
        const at = value.indexOf(key);
        return (
          <li key={key} className="flex items-center gap-3">
            <Switch aria-label={`${reportName(key)} on the dashboard`} checked={at >= 0} onCheckedChange={(on) => onChange(on ? [...value, key] : value.filter((one) => one !== key))} />
            <span className="min-w-0 flex-1 text-sm">{reportName(key)}</span>
            {at >= 0 ? <Order name={reportName(key)} at={at} last={value.length - 1} onMove={(by) => onChange(moved(value, at, by))} /> : null}
          </li>
        );
      })}
    </ul>
  );
}

import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Plus, Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Switch } from '@/components/ui/switch';
import type { CheckOf, SetupCheck, SetupDocument, SetupField } from '../types';
import { newKey } from './draft';
import { FieldsEditor } from './parts';

const OF: { value: CheckOf; label: string }[] = [{ value: 'lead', label: 'Lead' }, { value: 'deal', label: 'Deal' }, { value: 'person', label: 'Person' }, { value: 'company', label: 'Company' }];
const IS: { value: SetupCheck['is']; label: string }[] = [{ value: 'filled', label: 'is filled in' }, { value: 'at_most', label: 'is at most' }, { value: 'at_least', label: 'is at least' }];
/** As in the API (apps/api .../crm/setup/checks.ts). */
const BUILTIN: Record<CheckOf, { key: string; label: string; number?: true }[]> = {
  lead: [{ key: 'budget', label: 'Budget', number: true }, { key: 'quantity', label: 'Quantity' }, { key: 'product_group', label: 'Product group' }, { key: 'needed_by', label: 'Needed by' }],
  deal: [{ key: 'discount', label: 'Discount (%)', number: true }, { key: 'value', label: 'Worth', number: true }, { key: 'expected_on', label: 'Expected by' }],
  person: [{ key: 'phone', label: 'Phone' }, { key: 'email', label: 'Email' }, { key: 'city', label: 'City' }],
  company: [{ key: 'gstin', label: 'GSTIN' }, { key: 'city', label: 'City' }],
};
type Fields = Pick<SetupDocument, 'fields' | 'moreFields'>;
const isNumber = (one: SetupField) => one.type === 'number' || one.type === 'money';
const fieldsOf = ({ fields, moreFields }: Fields, of: CheckOf) => [...BUILTIN[of], ...(of === 'lead' ? fields.filter((one) => one.type !== 'calculated') : moreFields[of]).filter((one) => one.active).map((one) => ({ key: one.key, label: one.label, number: isNumber(one) }))];

/** What the server would refuse about the rules, in words. */
export function checksProblem(checks: SetupCheck[], fields: Fields): string | null {
  const wrong = checks.filter((one) => one.active).find((one) => !fieldsOf(fields, one.of).some((field) => field.key === one.field && (one.is === 'filled' || field.number)) || (one.is !== 'filled' && (one.value === null || Number.isNaN(one.value))));
  return wrong ? 'Finish every rule: choose what it looks at, and type the limit' : null;
}

/** The shop's own rules: what must be filled in, and how high or low a number may go. */
export function ChecksEditor({ value, fields, onChange }: { value: SetupCheck[]; fields: Fields; onChange: (value: SetupCheck[]) => void }) {
  const change = (at: number, part: Partial<SetupCheck>) => onChange(value.map((one, i) => (i === at ? { ...one, ...part } : one)));
  return (
    <>
      {value.length === 0 ? <p className="text-sm text-muted-foreground">No rules yet. Everything staff type is saved.</p> : null}
      <ol className="space-y-3">
        {value.map((one, i) => {
          const name = `rule ${i + 1}`;
          const choices = fieldsOf(fields, one.of);
          const number = choices.find((field) => field.key === one.field)?.number;
          return (
            <li key={one.key} className="space-y-2 rounded-lg border border-border p-3">
              <div className="flex flex-wrap items-center gap-2 text-sm">
                <ChoiceSelect aria-label={`What ${name} is about`} className="w-32" value={one.of} options={OF} onValueChange={(of) => change(i, { of: of as CheckOf, field: BUILTIN[of as CheckOf][0]!.key, is: 'filled', value: null })} />
                <ChoiceSelect aria-label={`Field of ${name}`} className="w-44" value={one.field} options={choices.map((field) => ({ value: field.key, label: field.label }))} onValueChange={(field) => change(i, { field, is: 'filled', value: null })} />
                <ChoiceSelect aria-label={`Test of ${name}`} className="w-36" value={one.is} options={number ? IS : IS.slice(0, 1)} onValueChange={(is) => change(i, { is: is as SetupCheck['is'], value: null })} />
                {one.is === 'filled' ? null : <Input aria-label={`Limit of ${name}`} type="number" step="any" inputMode="decimal" className="w-24" value={one.value ?? ''} onChange={(e) => change(i, { value: e.target.value === '' ? null : Number(e.target.value) })} />}
                <Switch aria-label={`${name} is on`} checked={one.active} onCheckedChange={(active) => change(i, { active })} />
                <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${name}`} onClick={() => onChange(value.filter((_, at) => at !== i))}><Trash2 aria-hidden="true" /></Button>
              </div>
              <Input aria-label={`What ${name} says`} value={one.message} maxLength={200} placeholder="What staff read when it is not right (optional)" onChange={(e) => change(i, { message: e.target.value })} />
            </li>
          );
        })}
      </ol>
      <Button type="button" variant="outline" className="mt-3" disabled={value.length >= 30} onClick={() => onChange([...value, { key: newKey('rule', value.map((one) => one.key), 'rule'), of: 'deal', field: 'discount', is: 'at_most', value: null, message: '', active: true }])}><Plus aria-hidden="true" /> Add a rule</Button>
    </>
  );
}

const MORE = [{ of: 'deal', title: 'Deals' }, { of: 'person', title: 'People' }, { of: 'company', title: 'Companies' }] as const;

export function MoreFieldsEditor({ value, live, onChange }: { value: SetupDocument['moreFields']; live: SetupDocument['moreFields']; onChange: (value: SetupDocument['moreFields']) => void }) {
  return (
    <div className="space-y-5">
      {MORE.map(({ of, title }) => (
        <section key={of} aria-label={title} className="space-y-2">
          <h3 className="text-sm font-semibold">{title}</h3>
          <FieldsEditor value={value[of]} live={live[of].map((one) => one.key)} questionKeys={BUILTIN[of].map((one) => one.key)} plain onChange={(fields) => onChange({ ...value, [of]: fields })} />
        </section>
      ))}
    </div>
  );
}

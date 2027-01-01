import { ChoiceSelect, type Choice } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Trash2 } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import type { AutomationChoices, Condition, ConditionField, SetupDocument } from '../types';
import { FIELDS, MOST, TESTS, newCondition, testsOf } from './automation-words';
import { replace } from './parts';

export type Context = { setup: SetupDocument; choices: AutomationChoices };

/** What a value is chosen from. Nothing: it is typed. */
function valuesOf(field: ConditionField, { setup, choices }: Context): Choice[] {
  if (field === 'source') return setup.sources.map((one) => ({ value: one.key, label: one.name }));
  if (field === 'status') return setup.statuses.map((one) => ({ value: one.key, label: one.name }));
  if (field === 'temperature') return [{ value: 'HOT', label: 'Hot' }, { value: 'WARM', label: 'Warm' }, { value: 'COLD', label: 'Cold' }];
  if (field === 'owner') return choices.people.map((one) => ({ value: one.id, label: one.name }));
  return field === 'replied' ? [{ value: 'yes', label: 'yes' }, { value: 'no', label: 'no' }] : [];
}

/** All of them have to hold. `least`: how many must stay. */
export function Conditions({ conditions, name, least = 0, onChange, ...context }: Context & { conditions: Condition[]; name: string; least?: number; onChange: (conditions: Condition[]) => void }) {
  return (
    <div className="space-y-2">
      {conditions.map((one, at) => {
        const own = `condition ${at + 1} of ${name}`;
        const values = valuesOf(one.field, context);
        const change = (part: Partial<Condition>) => onChange(replace(conditions, at, part));
        return (
          <div key={at} className="flex flex-wrap items-center gap-2">
            <span className="w-12 text-sm text-muted-foreground">{at === 0 ? 'when' : 'and'}</span>
            <ChoiceSelect aria-label={`What ${own} looks at`} className="w-full sm:w-48" value={one.field} onValueChange={(field) => change({ field: field as ConditionField, is: 'equals', value: '' })} options={Object.entries(FIELDS).map(([value, label]) => ({ value, label }))} />
            <ChoiceSelect aria-label={`Test of ${own}`} className="w-32" value={one.is} onValueChange={(is) => change({ is: is as Condition['is'] })} options={testsOf(one.field).map((value) => ({ value, label: TESTS[value] }))} />
            {one.is === 'empty' || one.is === 'filled' ? null : values.length > 0
              ? <ChoiceSelect aria-label={`Value of ${own}`} className="w-full sm:w-48" value={one.value} emptyLabel="Choose…" onValueChange={(value) => change({ value })} options={values} />
              : <Input aria-label={`Value of ${own}`} className="w-48" value={one.value} maxLength={100} onChange={(e) => change({ value: e.target.value })} />}
            {conditions.length > least ? <Button type="button" variant="ghost" size="icon" aria-label={`Remove ${own}`} onClick={() => onChange(conditions.filter((_, i) => i !== at))}><Trash2 aria-hidden="true" /></Button> : null}
          </div>
        );
      })}
      {conditions.length < MOST.conditions ? <Button type="button" size="sm" variant="ghost" aria-label={`Add a condition to ${name}`} onClick={() => onChange([...conditions, newCondition()])}>{conditions.length > 0 ? 'Add a condition' : 'Only for some leads…'}</Button> : null}
    </div>
  );
}

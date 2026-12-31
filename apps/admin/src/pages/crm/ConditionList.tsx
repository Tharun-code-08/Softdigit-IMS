import { buttonClass } from '@/components/ui/button';
import { Select } from '@/components/ui/Select';
import { FIELDS, TESTS } from '@/lib/crm-automation-words';
import type { CrmCondition, CrmConditionField, CrmSetup } from '@/lib/crm-setup-api';
import { MOST, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { inputClass, RemoveButton } from './parts';
import type { Choices } from './StepList';

/** What a value of this field is chosen from. Empty: it is typed. */
function optionsOf(field: CrmConditionField, setup: CrmSetup, choices: Choices): [string, string][] {
  if (field === 'source') return setup.sources.map((one) => [one.key, one.name]);
  if (field === 'status') return setup.statuses.map((one) => [one.key, one.name]);
  if (field === 'temperature') return [['HOT', 'Hot'], ['WARM', 'Warm'], ['COLD', 'Cold']];
  if (field === 'owner') return choices.people.map((one) => [one.id, one.name]);
  if (field === 'replied') return [['yes', 'yes'], ['no', 'no']];
  return [];
}

/** All of them must hold. */
export function ConditionList({ conditions, name, least = 0, setup, choices, onChange }: { conditions: CrmCondition[]; name: string; least?: number; setup: CrmSetup; choices: Choices; onChange: (conditions: CrmCondition[]) => void }) {
  return (
    <>
      {conditions.map((one, at) => {
        const own = `${name}, condition ${at + 1}`;
        const options = optionsOf(one.field, setup, choices);
        const change = (patch: Partial<CrmCondition>) => onChange(replacedAt(conditions, at, { ...one, ...patch }));
        return (
          <div key={at} className="flex flex-wrap items-center gap-2">
            {at > 0 && <span className="text-sm text-slate-500">and</span>}
            <Select aria-label={`${own}: what`} value={one.field} onChange={(event) => change({ field: event.target.value as CrmConditionField, is: 'equals', value: '' })} className="w-40">
              {(Object.keys(FIELDS) as CrmConditionField[]).map((field) => (
                <option key={field} value={field}>
                  {FIELDS[field]}
                </option>
              ))}
            </Select>
            <Select aria-label={`${own}: test`} value={one.is} onChange={(event) => change({ is: event.target.value as CrmCondition['is'] })} className="w-32">
              {(Object.keys(TESTS) as CrmCondition['is'][]).filter((test) => (test === 'at_least' ? one.field === 'budget' : true)).map((test) => (
                <option key={test} value={test}>
                  {TESTS[test]}
                </option>
              ))}
            </Select>
            {one.is !== 'empty' && one.is !== 'filled' && (options.length > 0 ? (
              <Select aria-label={`${own}: value`} value={one.value} onChange={(event) => change({ value: event.target.value })} className="w-48">
                <option value="">Choose</option>
                {options.map(([value, label]) => (
                  <option key={value} value={value}>
                    {label}
                  </option>
                ))}
              </Select>
            ) : (
              <input aria-label={`${own}: value`} value={one.value} maxLength={100} onChange={(event) => change({ value: event.target.value })} className={`${inputClass} !w-48`} />
            ))}
            {conditions.length > least && <RemoveButton name={own} onClick={() => onChange(removedAt(conditions, at))} />}
          </div>
        );
      })}
      {conditions.length < MOST.conditions && (
        <button type="button" onClick={() => onChange([...conditions, { field: 'source', is: 'equals', value: '' }])} className={buttonClass('ghost', 'sm')}>
          {conditions.length > 0 ? 'Add a condition' : 'Only for some leads…'}
        </button>
      )}
    </>
  );
}

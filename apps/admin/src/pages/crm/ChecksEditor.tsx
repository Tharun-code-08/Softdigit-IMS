import { Select } from '@/components/ui/Select';
import { buttonClass } from '@/components/ui/button';
import type { CrmCheck, CrmCheckOf } from '@/lib/crm-setup-api';
import { BUILTIN_FIELDS, checkedFields, keyFromName, MOST, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { inputClass, RemoveButton, Row, Rows, Switch, type EditorProps } from './parts';

const OF: Record<CrmCheckOf, string> = { lead: 'Lead', deal: 'Deal', person: 'Person', company: 'Company' };
const IS: Record<CrmCheck['is'], string> = { filled: 'is filled in', at_most: 'is at most', at_least: 'is at least' };

/** What must be right before staff can save something. Nothing that comes in by itself is stopped. */
export function ChecksEditor({ setup, change }: EditorProps) {
  const { checks } = setup;
  const set = (at: number, part: Partial<CrmCheck>) => change('checks', replacedAt(checks, at, { ...checks[at], ...part }));
  return (
    <>
      {checks.length === 0 && <p className="text-sm text-slate-600">No rules yet. Everything staff type is saved.</p>}
      <Rows>
        {checks.map((check, i) => {
          const name = `rule ${i + 1}`;
          const fields = checkedFields(setup, check.of);
          const number = fields.find((one) => one.key === check.field)?.number;
          return (
            <Row key={check.key} title={
              <div className="flex flex-wrap items-center gap-2">
                <Select aria-label={`What ${name} is about`} value={check.of} className="w-32" onChange={(e) => { const of = e.target.value as CrmCheckOf; set(i, { of, field: BUILTIN_FIELDS[of][0].key, is: 'filled', value: null }); }}>
                  {Object.entries(OF).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
                <Select aria-label={`Field of ${name}`} value={check.field} className="w-48" onChange={(e) => set(i, { field: e.target.value, is: 'filled', value: null })}>
                  {fields.map((one) => <option key={one.key} value={one.key}>{one.label}</option>)}
                </Select>
                <Select aria-label={`Test of ${name}`} value={check.is} className="w-36" onChange={(e) => set(i, { is: e.target.value as CrmCheck['is'], value: null })}>
                  {Object.entries(IS).filter(([value]) => number || value === 'filled').map(([value, label]) => <option key={value} value={value}>{label}</option>)}
                </Select>
                {check.is !== 'filled' && <input type="number" step="any" aria-label={`Limit of ${name}`} value={check.value ?? ''} onChange={(e) => set(i, { value: e.target.value === '' ? null : Number(e.target.value) })} className={`${inputClass} !w-24`} />}
              </div>
            }>
              <RemoveButton name={name} onClick={() => change('checks', removedAt(checks, i))} />
              <Switch on={check.active} label={name} onChange={(active) => set(i, { active })} />
              <input aria-label={`What ${name} says`} value={check.message} maxLength={200} placeholder="What staff read when it is not right (optional)" onChange={(e) => set(i, { message: e.target.value })} className={inputClass} />
            </Row>
          );
        })}
      </Rows>
      <button type="button" disabled={checks.length >= MOST.checks} className={`${buttonClass('secondary')} mt-3`} onClick={() => change('checks', [...checks, { key: keyFromName('rule', checks.map((one) => one.key), 'rule'), of: 'deal', field: 'discount', is: 'at_most', value: null, message: '', active: true }])}>Add a rule</button>
    </>
  );
}

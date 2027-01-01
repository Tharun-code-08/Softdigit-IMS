import { useState } from 'react';
import { Select } from '@/components/ui/Select';
import type { CrmMoreFieldType, CrmMoreOf, CrmSetup } from '@/lib/crm-setup-api';
import { BUILTIN_FIELDS, keyFromName, MOST, NAME_LENGTH, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { AddByName, inputClass, RemoveButton, Row, Rows, Switch, WordList, type EditorProps } from './parts';

const TYPES: Record<CrmMoreFieldType, string> = { text: 'Text', number: 'Number', date: 'Date', yes_no: 'Yes or no', choice: 'Choice from a list', money: 'Amount of money', phone: 'Phone number', email: 'Email address', link: 'Web address' };
const OF: { of: CrmMoreOf; title: string; one: string }[] = [{ of: 'deal', title: 'Deals', one: 'deal' }, { of: 'person', title: 'People', one: 'person' }, { of: 'company', title: 'Companies', one: 'company' }];

/** The shop's own fields of a deal, a person and a company. Those of a lead are a question of their own. */
export function MoreFieldsEditor({ setup, live, change }: EditorProps) {
  return (
    <div className="space-y-6">
      {OF.map(({ of, title, one }) => (
        <section key={of} aria-label={title}>
          <h3 className="text-sm font-semibold text-slate-900">{title}</h3>
          <Fields one={one} fields={setup.moreFields[of]} taken={BUILTIN_FIELDS[of].map((field) => field.key)} live={live.moreFields[of].map((field) => field.key)} onChange={(fields) => change('moreFields', { ...setup.moreFields, [of]: fields })} />
        </section>
      ))}
      <p className="text-xs text-slate-500">The type cannot be changed later. Add a new field and switch the old one off.</p>
    </div>
  );
}

function Fields({ one, fields, taken, live, onChange }: { one: string; fields: CrmSetup['moreFields'][CrmMoreOf]; taken: string[]; live: string[]; onChange: (fields: CrmSetup['moreFields'][CrmMoreOf]) => void }) {
  const [type, setType] = useState<CrmMoreFieldType>('text');
  return (
    <>
      {fields.length === 0 && <p className="mt-1 text-sm text-slate-600">No fields of its own yet.</p>}
      <Rows>
        {fields.map((field, i) => {
          const name = field.label || `Field ${i + 1}`;
          return (
            <Row key={field.key} note={TYPES[field.type]} title={<input aria-label={`Name of field ${i + 1} of a ${one}`} value={field.label} maxLength={NAME_LENGTH} onChange={(e) => onChange(replacedAt(fields, i, { ...field, label: e.target.value }))} className={inputClass} />}>
              {!live.includes(field.key) && <RemoveButton name={name} onClick={() => onChange(removedAt(fields, i))} />}
              <Switch on={field.active} label={name} onChange={(active) => onChange(replacedAt(fields, i, { ...field, active }))} />
              {field.type === 'choice' && <div className="w-full"><WordList label={`Choices of ${name}`} words={field.choices} most={MOST.choices} maxLength={NAME_LENGTH} onChange={(choices) => onChange(replacedAt(fields, i, { ...field, choices }))} /></div>}
            </Row>
          );
        })}
      </Rows>
      <AddByName label={`New field of a ${one}`} button={`Add to ${one}`} existing={fields.map((field) => field.label)} full={fields.length >= MOST.moreFields}
        onAdd={(label) => onChange([...fields, { key: keyFromName(label, [...taken, ...fields.map((field) => field.key)], 'field'), label, type, choices: [], active: true }])}>
        <label className="block text-sm font-medium text-slate-900">
          Type
          <Select value={type} onChange={(e) => setType(e.target.value as CrmMoreFieldType)} className="mt-1 block w-48">
            {Object.entries(TYPES).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </Select>
        </label>
      </AddByName>
    </>
  );
}

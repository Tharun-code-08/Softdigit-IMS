import { useState } from 'react';
import { Select } from '@/components/ui/Select';
import type { CrmFieldType } from '@/lib/crm-setup-api';
import { answerKeys, keyFromName, MOST, NAME_LENGTH, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { HiddenEditor } from './HiddenEditor';
import { AddByName, inputClass, RemoveButton, Row, Rows, Switch, WordList, type EditorProps } from './parts';

const TYPES: Record<CrmFieldType, string> = { text: 'Text', number: 'Number', date: 'Date', yes_no: 'Yes or no', choice: 'Choice from a list', money: 'Amount of money', phone: 'Phone number', email: 'Email address', link: 'Web address', calculated: 'Worked out from other fields', person: 'Team member', product: 'Product', file: 'File of the lead' };

export function FieldsEditor({ setup, live, change, ...rest }: EditorProps) {
  const { fields } = setup;
  const [type, setType] = useState<CrmFieldType>('text');
  return (
    <>
      {fields.length === 0 && <p className="text-sm text-slate-600">No extra fields yet. A lead always has a name, phone, email, company, city, need, budget and delivery date.</p>}
      <Rows>
        {fields.map((field, i) => {
          const name = field.label || `Field ${i + 1}`;
          return (
            <Row
              key={field.key}
              title={<input aria-label={`Name of field ${i + 1}`} value={field.label} maxLength={NAME_LENGTH} onChange={(e) => change('fields', replacedAt(fields, i, { ...field, label: e.target.value }))} className={inputClass} />}
              note={TYPES[field.type]}
            >
              {!live.fields.some((one) => one.key === field.key) && <RemoveButton name={name} onClick={() => change('fields', removedAt(fields, i))} />}
              <Switch on={field.active} label={name} onChange={(active) => change('fields', replacedAt(fields, i, { ...field, active }))} />
              {field.type === 'calculated' && (
                <label className="block w-full text-sm font-medium text-slate-900">
                  How it is worked out
                  <input aria-label={`Formula of ${name}`} value={field.formula ?? ''} maxLength={200} placeholder="budget - cost" onChange={(e) => change('fields', replacedAt(fields, i, { ...field, formula: e.target.value }))} className={`${inputClass} mt-1 w-full`} />
                  <span className="mt-1 block text-xs font-normal text-slate-500">Use + - * / and brackets, with these names: {['budget', ...fields.filter((one) => one.type === 'number' || one.type === 'money').map((one) => one.key)].join(', ')}.</span>
                </label>
              )}
              {field.type === 'choice' && (
                <div className="w-full">
                  <WordList label={`Choices of ${name}`} words={field.choices} most={MOST.choices} maxLength={NAME_LENGTH} onChange={(choices) => change('fields', replacedAt(fields, i, { ...field, choices }))} />
                </div>
              )}
            </Row>
          );
        })}
      </Rows>
      <AddByName
        label="New field"
        button="Add a field"
        existing={fields.map((one) => one.label)}
        full={fields.length >= MOST.fields}
        onAdd={(label) => change('fields', [...fields, { key: keyFromName(label, answerKeys(setup), 'field'), label, type, choices: [], active: true }])}
      >
        <label className="block text-sm font-medium text-slate-900">
          Type
          <Select value={type} onChange={(e) => setType(e.target.value as CrmFieldType)} className="mt-1 block w-48">
            {Object.entries(TYPES).map(([value, label]) => (
              <option key={value} value={value}>
                {label}
              </option>
            ))}
          </Select>
        </label>
      </AddByName>
      <p className="mt-2 text-xs text-slate-500">The type cannot be changed later. Add a new field and switch the old one off.</p>
      <HiddenEditor setup={setup} live={live} change={change} {...rest} />
    </>
  );
}

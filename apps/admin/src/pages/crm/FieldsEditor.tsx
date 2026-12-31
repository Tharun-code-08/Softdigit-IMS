import { useState } from 'react';
import { Select } from '@/components/ui/Select';
import type { CrmFieldType } from '@/lib/crm-setup-api';
import { answerKeys, keyFromName, MOST, NAME_LENGTH, removedAt, replacedAt } from '@/lib/crm-setup-editing';
import { HiddenEditor } from './HiddenEditor';
import { AddByName, inputClass, RemoveButton, Row, Rows, Switch, WordList, type EditorProps } from './parts';

const TYPES: Record<CrmFieldType, string> = { text: 'Text', number: 'Number', date: 'Date', yes_no: 'Yes or no', choice: 'Choice from a list' };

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

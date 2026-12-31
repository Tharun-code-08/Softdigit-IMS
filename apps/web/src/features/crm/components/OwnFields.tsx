import { useId } from 'react';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import type { Answer, SetupDocument } from '../types';
import { FileInput, PersonInput, ProductInput } from './RefInput';
import { answerText, ownFields } from '../words';

/** A calculated field is read only: the server works it out. */
const typedFields = (document: SetupDocument | undefined) => ownFields(document).filter((one) => one.type !== 'calculated');
const INPUT = { text: 'text', number: 'number', date: 'date', yes_no: 'text', choice: 'text', money: 'number', phone: 'tel', email: 'email', link: 'url', calculated: 'text', person: 'text', product: 'text', file: 'text' } as const;
const PICKED = { person: PersonInput, product: ProductInput } as const;

/** What is typed, as text; `yes` and `no` for a yes-or-no field. */
export type TypedAnswers = Record<string, string>;

export const typedFrom = (document: SetupDocument | undefined, answers: Record<string, unknown>): TypedAnswers =>
  Object.fromEntries(typedFields(document).map(({ key, type }) => [key, type === 'yes_no' && typeof answers[key] === 'boolean' ? (answers[key] ? 'yes' : 'no') : answerText(answers[key])]));

/** What was typed, each answer in the type the server checks; an emptied one becomes null. Left out when `before` had the same. */
export function answersFrom(document: SetupDocument | undefined, typed: TypedAnswers, before: TypedAnswers = {}): Record<string, Answer> {
  return Object.fromEntries(
    typedFields(document).flatMap(({ key, type }): [string, Answer][] => {
      const text = (typed[key] ?? '').trim();
      if (text === (before[key] ?? '').trim()) return [];
      if (!text) return [[key, null]];
      return [[key, type === 'yes_no' ? text === 'yes' : type === 'number' || type === 'money' ? Number(text) : text]];
    }),
  );
}

/** The fields the company added in its CRM settings. */
export function OwnFields({ document, value, onChange, shopId, leadId, refs }: { document: SetupDocument | undefined; value: TypedAnswers; onChange: (value: TypedAnswers) => void; shopId: string | null; leadId?: string; refs?: Record<string, { name: string }> }) {
  const id = useId();
  return (
    <>
      {typedFields(document).filter((one) => one.type !== 'file' || leadId).map((field) => {
        const set = (text: string) => onChange({ ...value, [field.key]: text });
        const common = { id: `${id}-${field.key}`, value: value[field.key] ?? '' };
        const choices = field.type === 'yes_no' ? [{ value: 'yes', label: 'Yes' }, { value: 'no', label: 'No' }] : field.choices.map((one) => ({ value: one, label: one }));
        const pick = { ...common, label: field.label, shopId, onChange: set, current: refs?.[field.key]?.name };
        const Picked = field.type === 'person' || field.type === 'product' ? PICKED[field.type] : null;
        return (
          <div key={field.key} className="space-y-1.5">
            <Label htmlFor={common.id}>{field.label}</Label>
            {Picked ? <Picked {...pick} /> : field.type === 'file' ? <FileInput {...pick} leadId={leadId!} /> : field.type === 'choice' || field.type === 'yes_no'
              ? <ChoiceSelect {...common} options={choices} emptyLabel="Not known" onValueChange={set} />
              : <Input {...common} type={INPUT[field.type]} step={field.type === 'number' ? 'any' : field.type === 'money' ? '0.01' : undefined} maxLength={500} onChange={(e) => set(e.target.value)} />}
          </div>
        );
      })}
    </>
  );
}

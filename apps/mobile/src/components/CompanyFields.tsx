import { DetailField } from '@/components/DetailField';
import { FieldInput } from '@/components/FieldInput';
import { FormSection } from '@/components/FormSection';
import { optionsFor, shownAnswer, storedText, type CompanyField, type OwnAnswers, type StoredFields } from '@/lib/company-fields';
import type { FieldErrors } from '@/lib/errors';

/**
 * "Additional fields" of a form: those that the company has made for itself. Nothing when there are none. The answers live in the
 * form as its field `own`, an empty object in `start`, so that the draft and an unfinished save carry them along:
 *
 *   const company = useCompanyFields('sales');
 *   const form = useCreateForm({ …, company, names: { customFields: 'own' }, groups: ['own'] });
 *   <CompanyFields own={company.own} value={form.values.own} onChange={(own) => form.set({ own })} errors={form.groupErrors('own')} disabled={form.locked} />
 *   body: { …, ...ownBody(company.own, form.values.own) }
 *
 * `stored`: the `customFields` of the record that is changed, null when it has none. Left out for a new one, which shows the defaults.
 */
export function CompanyFields({ own, value, stored, onChange, errors, disabled = false }: {
  own: readonly CompanyField[];
  value: OwnAnswers;
  stored?: StoredFields;
  onChange: (value: OwnAnswers) => void;
  /** What is wrong, by the key of the field. */
  errors?: FieldErrors;
  disabled?: boolean;
}) {
  if (own.length === 0) return null;
  return (
    <FormSection title="Additional fields">
      {own.map((field) => {
        const { fieldKey, label, fieldType, required, writable, validation } = field;
        // Somebody who may not change it reads it.
        if (!writable) return <DetailField key={fieldKey} label={label} value={storedText(field, stored === undefined ? { [fieldKey]: field.defaultValue } : stored) || '—'} />;
        const set = (answer: OwnAnswers[string]) => onChange({ ...value, [fieldKey]: answer });
        return (
          <FieldInput
            key={fieldKey}
            field={{ label, type: fieldType, options: optionsFor(field, stored) }}
            value={shownAnswer(field, value, stored)}
            onChange={set}
            onClear={required ? undefined : () => set(null)}
            isRequired={required}
            error={errors?.[fieldKey]}
            maxLength={validation?.maxLength}
            disabled={disabled}
            folds
          />
        );
      })}
    </FormSection>
  );
}

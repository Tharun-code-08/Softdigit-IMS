import type { FieldOf } from '@/components/forms/field-of';
import { Fold } from '@/components/kit/Fold';
import { DayField, TextField } from '@/components/kit/Fields';
import { SelectField } from '@/components/SelectField';
import type { CompanyRules } from '@/lib/company-fields';
import type { PaymentTerms } from '@/lib/documents/bill-form';
import { fieldLabel, isAsked, isShown } from '@/lib/documents/standard-fields';
import { formatDate } from '@/lib/kit/dates';

const USUAL = 'The customer’s usual terms';

/**
 * When a bill is to be paid, and what is written on it. It is closed, as most bills need none of it, and opens by itself when the
 * company asks for some of it, or when something is filled in or wrong there.
 */
export function BillTerms({ company, offered, due, from, terms, dueDate, remarks }: {
  company: CompanyRules;
  /** The terms that can be named (hooks/use-payment-terms). None: the field is not there. */
  offered: readonly PaymentTerms[];
  /** When the server says that it is due, as YYYY-MM-DD. */
  due: string | null;
  /** The day of the bill. */
  from: string;
  terms: FieldOf<PaymentTerms | null>;
  dueDate: FieldOf<string>;
  remarks: FieldOf<string>;
}) {
  const hasDue = isShown(company, 'dueDate');
  const hasRemarks = isShown(company, 'remarks');
  // One that is no longer offered still shows, as it is sent: the server then says why it cannot be used.
  const chosen = terms.value;
  const choices = chosen && !offered.some(({ id }) => id === chosen.id) ? [chosen, ...offered] : offered;
  if (!hasDue && !hasRemarks && choices.length === 0) return null;

  const isNeeded = isAsked(company, 'dueDate') || isAsked(company, 'remarks');
  const isFilled = chosen !== null || dueDate.value !== '' || remarks.value !== '';
  const day = dueDate.value || due;
  const summary = [day ? `Due ${formatDate(day)}` : null, chosen?.name].filter(Boolean).join(' · ');
  return (
    <Fold title="Terms and notes" summary={summary || 'When it is to be paid, and remarks'} opens={terms.error ?? dueDate.error ?? remarks.error ?? (isNeeded || isFilled)}>
      {choices.length > 0 ? (
        <SelectField
          label="Payment terms"
          value={chosen?.id ?? ''}
          options={[{ value: '', label: USUAL }, ...choices.map(({ id, name }) => ({ value: id, label: name }))]}
          onChange={(id) => terms.onChange(choices.find((one) => one.id === id) ?? null)}
          disabled={terms.disabled}
          error={terms.error}
        />
      ) : null}
      {hasDue ? (
        <DayField
          label={fieldLabel(company, 'dueDate')}
          {...dueDate}
          min={from || undefined}
          isOptional={!isAsked(company, 'dueDate')}
          hint={due && !dueDate.value ? `Left empty: ${formatDate(due)}, from the payment terms.` : undefined}
        />
      ) : null}
      {hasRemarks ? <TextField label={fieldLabel(company, 'remarks')} {...remarks} multiline maxLength={500} /> : null}
    </Fold>
  );
}

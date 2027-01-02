import type { ReactNode } from 'react';
import { FormSection } from '@/components/FormSection';
import type { FormPart } from '@/components/forms/form-part';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { RequestLinesEditor } from '@/components/RequestLinesEditor';
import { SelectField } from '@/components/SelectField';
import { PURPOSES, type RequestForm } from '@/lib/material-request';

const TO = PURPOSES.map(({ value, label }) => ({ value, label }));

/** The fields of a material request. A new one and a change have the same ones, but for the shop, which stays once it is saved. */
export function RequestFields({ form, shop }: { form: FormPart<RequestForm>; /** In front of them: the choice of the shop, or its name. */ shop: ReactNode }) {
  const { shopId, lines } = form.values;
  const purpose = form.field('purpose');
  return (
    <>
      {shop}
      <SelectField label="What for" options={TO} {...purpose} onChange={(value) => purpose.onChange(value as RequestForm['purpose'])} />
      <DayField label="Needed by" isOptional {...form.field('requiredBy')} />

      <FormSection title={`Products (${lines.length})`}>
        <MarkedGroup error={form.field('lines').error}>
          <RequestLinesEditor lines={lines} onChange={(more) => form.set((now) => ({ lines: more(now.lines) }))} shopId={shopId} editable={!form.locked} errors={form.lineErrors('lines')} />
        </MarkedGroup>
      </FormSection>

      <FormSection title="Notes">
        <TextField {...form.field('notes')} multiline maxLength={1000} accessibilityLabel="Notes" />
      </FormSection>
    </>
  );
}

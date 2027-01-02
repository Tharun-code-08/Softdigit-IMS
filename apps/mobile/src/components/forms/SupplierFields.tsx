import { CompanyFields } from '@/components/CompanyFields';
import { FormSection } from '@/components/FormSection';
import type { FormPart } from '@/components/forms/form-part';
import { GstinCheck } from '@/components/forms/GstinCheck';
import { StateField, TextField, YesNoField } from '@/components/kit/Fields';
import type { CompanyField, StoredFields } from '@/lib/company-fields';
import { addressFrom, nameFrom } from '@/lib/gstin';
import type { SupplierEntry } from '@/lib/supplier-form';

/** The fields of a supplier. Bank details and TDS stay on the website. */
export function SupplierFields({ form, own, stored, isChange = false, isOneTime = false }: {
  form: FormPart<SupplierEntry>;
  /** The company's own fields, and what the supplier holds of them. */
  own: readonly CompanyField[];
  stored?: StoredFields;
  isChange?: boolean;
  /** One-time purchase orders are booked to this supplier: it keeps its name, and stays in use. */
  isOneTime?: boolean;
}) {
  const { field, locked } = form;
  return (
    <>
      <TextField label="Name *" {...field('supplierName')} autoCapitalize="words" maxLength={150} disabled={locked || isOneTime} hint={isOneTime ? 'One-time purchase orders are booked to this name, so it stays.' : undefined} />
      <TextField label="Contact person" {...field('contactPerson')} autoCapitalize="words" />
      <TextField label="Phone" {...field('phone')} keyboardType="phone-pad" />
      <TextField label="Email" {...field('email')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} hint="Purchase orders are emailed here." />
      <TextField label="Payment terms" {...field('paymentTerms')} placeholder="e.g. 30 days" />
      {isChange && !isOneTime ? <YesNoField label="In use" hint="Switched off, it is no longer offered on new documents." {...field('isActive')} /> : null}

      <FormSection title="Tax">
        <TextField label="GSTIN" {...field('taxId')} autoCapitalize="characters" autoCorrect={false} maxLength={15} hint="It decides the GST on their bills." />
        <GstinCheck gstin={form.values.taxId} disabled={locked} onUse={(found) => form.set(({ supplierName }) => ({ ...addressFrom(found), supplierName: nameFrom(found, supplierName) }))} />
      </FormSection>

      <FormSection title="Address">
        <TextField label="Street" {...field('street')} />
        <TextField label="City" {...field('city')} />
        <TextField label="PIN code" {...field('postalCode')} keyboardType="number-pad" maxLength={6} />
        <StateField {...field('state')} />
      </FormSection>

      <CompanyFields own={own} stored={stored} value={form.values.own} onChange={(answers) => form.set({ own: answers })} errors={form.groupErrors('own')} disabled={locked} />
    </>
  );
}

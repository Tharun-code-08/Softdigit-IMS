import { CompanyFields } from '@/components/CompanyFields';
import { FormSection } from '@/components/FormSection';
import type { FormPart } from '@/components/forms/form-part';
import { GstinCheck } from '@/components/forms/GstinCheck';
import { MarkedGroup, StateField, TextField, YesNoField } from '@/components/kit/Fields';
import { ShopChips } from '@/components/ShopChips';
import { Subtitle } from '@/components/ui';
import type { CompanyField, StoredFields } from '@/lib/company-fields';
import type { CustomerEntry } from '@/lib/customer-form';
import { addressFrom, nameFrom, panFrom } from '@/lib/gstin';

/** The fields of a customer. The credit limit stays on the website, as it needs a credit controller. */
export function CustomerFields({ form, own, stored, shops = [], isChange = false, isWalkIn = false }: {
  form: FormPart<CustomerEntry>;
  /** The company's own fields, and what the customer holds of them. */
  own: readonly CompanyField[];
  stored?: StoredFields;
  /** Where a new customer can belong to. A saved one stays in its shop. */
  shops?: readonly { id: string; shopName: string }[];
  isChange?: boolean;
  /** The shop's own record for walk-in customers: each walk-in sale puts it in use again. */
  isWalkIn?: boolean;
}) {
  const { field, locked, values } = form;
  const shop = field('shopId');
  return (
    <>
      {!isChange && (shops.length > 1 || shop.error) ? (
        <MarkedGroup error={shop.error}>
          <Subtitle>Shop</Subtitle>
          <ShopChips shops={shops} value={values.shopId} onChange={shop.onChange} disabled={locked} />
        </MarkedGroup>
      ) : null}
      <TextField label="Name *" {...field('customerName')} autoCapitalize="words" maxLength={150} />
      <TextField label="Phone" {...field('phone')} keyboardType="phone-pad" />
      <TextField label="Email" {...field('email')} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} hint="Invoices and receipts are emailed here." />
      {isChange && !isWalkIn ? <YesNoField label="In use" hint="Switched off, the customer is no longer offered on new documents." {...field('isActive')} /> : null}

      <FormSection title="Tax">
        <TextField label="GSTIN" {...field('taxId')} autoCapitalize="characters" autoCorrect={false} maxLength={15} hint="For a registered business. It decides CGST + SGST or IGST." />
        <GstinCheck gstin={values.taxId} disabled={locked} onUse={(found) => form.set(({ customerName, pan }) => ({ ...addressFrom(found), customerName: nameFrom(found, customerName), pan: panFrom(found, pan) }))} />
        <TextField label="PAN" {...field('pan')} autoCapitalize="characters" autoCorrect={false} maxLength={10} />
      </FormSection>

      <FormSection title="Address">
        <TextField label="Street" {...field('street')} />
        <TextField label="City" {...field('city')} />
        <TextField label="PIN code" {...field('postalCode')} keyboardType="number-pad" maxLength={6} />
        <StateField {...field('state')} hint="Without a GSTIN, the state decides where goods are supplied." />
      </FormSection>

      <CompanyFields own={own} stored={stored} value={values.own} onChange={(answers) => form.set({ own: answers })} errors={form.groupErrors('own')} disabled={locked} />
    </>
  );
}

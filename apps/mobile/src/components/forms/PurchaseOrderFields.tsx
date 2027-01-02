import { useRef, useState } from 'react';
import { CompanyFields } from '@/components/CompanyFields';
import { DetailField } from '@/components/DetailField';
import { FormSection } from '@/components/FormSection';
import type { FormPart } from '@/components/forms/form-part';
import { PickedParty } from '@/components/forms/PickedParty';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { PoLinesEditor } from '@/components/PoLinesEditor';
import { SelectField } from '@/components/SelectField';
import { ChoiceChips } from '@/components/ShopChips';
import { SupplierPicker } from '@/components/SupplierPicker';
import { Subtitle } from '@/components/ui';
import type { Shop } from '@/hooks/use-shops';
import type { CompanyRules, StoredFields } from '@/lib/company-fields';
import { companyToday } from '@/lib/kit/clock';
import { DEPARTMENT_OPTIONS, FOB_OPTIONS, PAYMENT_TERMS, PO_TYPES, SHIP_VIA_OPTIONS, SHIPPING_TERMS_OPTIONS, unseenLine, type OneTimeSupplier, type PoEntry, type PoType } from '@/lib/po-form';

type Option = { value: string; label: string; description?: string };
const same = (items: readonly string[]): Option[] => items.map((value) => ({ value, label: value }));
const NONE: Option = { value: '', label: 'None' };
/** A value from the website that is none of these stays as a choice of its own. */
const withValue = (options: readonly Option[], value: string): Option[] => [...options, ...(value && !options.some((option) => option.value === value) ? [{ value, label: value }] : [])];

const TYPES = PO_TYPES.map(({ value, label }) => ({ value, label }));
const TERMS = same(PAYMENT_TERMS);
const DEPARTMENTS = [NONE, ...same(DEPARTMENT_OPTIONS)];
const CARRIERS = [NONE, ...SHIP_VIA_OPTIONS];
/** With the words that the printed order has. */
const FOB = [NONE, ...FOB_OPTIONS.map((one): Option => ({ ...one, description: one.value }))];
const SHIPPING = [NONE, ...SHIPPING_TERMS_OPTIONS];
const NUMBERS = [{ value: 'auto', label: 'Automatic' }, { value: 'manual', label: 'Type my own' }] as const;

/**
 * The fields of a purchase order, laid out as on the web: the order, its shipping, the remarks, and the items with the sums of the
 * order. A new order and a change of a draft have the same ones, but for its number.
 */
export function PurchaseOrderFields({ form, shops, plants, company, pricesIncludeTax, shipping, stored, isChange = false, isFromQuote = false }: {
  form: FormPart<PoEntry>;
  /** The shops that can be chosen, and all of the company with their addresses. */
  shops: readonly { id: string; shopName: string }[];
  plants: readonly Shop[];
  company: CompanyRules;
  pricesIncludeTax: boolean;
  /** Of a saved order: its shipping amount, and its own fields. */
  shipping?: number;
  stored?: StoredFields;
  isChange?: boolean;
  /** Made from a supplier's quote: the supplier, the shop and what can be on it are settled. */
  isFromQuote?: boolean;
}) {
  const { values, field, set, locked } = form;
  const { poType, supplier, oneTime, shopId, useManualPoNumber, lines } = values;
  const [firstKey] = useState(() => Date.now());
  const made = useRef(0);
  const ofOneTime = form.groupErrors('oneTime');
  const setOneTime = (more: Partial<OneTimeSupplier>) => set((now) => ({ oneTime: { ...now.oneTime, ...more } }));
  const isHidden = (name: string) => company.hidden.has(name);
  const isAsked = (name: string) => company.mandatory.has(name) && !isHidden(name);
  const shop = field('shopId');

  return (
    <>
      <FormSection title="Order details">
        {isFromQuote ? null : <SelectField label="Order type" {...field('poType')} options={TYPES} onChange={(type) => set({ poType: type as PoType, ...(type === 'ONE_TIME' ? { supplier: null } : {}) })} />}

        {poType === 'ONE_TIME' ? (
          <>
            <TextField label="Supplier name *" value={oneTime.name} error={ofOneTime.name} disabled={locked} maxLength={120} onChange={(name) => setOneTime({ name })} />
            <TextField label="Mobile number *" value={oneTime.phone} error={ofOneTime.phone} disabled={locked} maxLength={20} keyboardType="phone-pad" onChange={(phone) => setOneTime({ phone })} />
            <TextField label="Email (optional)" value={oneTime.email} error={ofOneTime.email} disabled={locked} keyboardType="email-address" autoCapitalize="none" autoCorrect={false} onChange={(email) => setOneTime({ email })} />
          </>
        ) : (
          <MarkedGroup error={field('supplier').error}>
            <Subtitle>Supplier</Subtitle>
            {supplier ? (
              <PickedParty name={supplier.supplierName} changeLabel="Change supplier" onChange={locked || isFromQuote ? undefined : () => set({ supplier: null })} />
            ) : locked ? null : <SupplierPicker excludeOneTime adds={{ shopId }} onPick={({ id, supplierName }) => set({ supplier: { id, supplierName } })} />}
          </MarkedGroup>
        )}

        {isFromQuote ? (shops.length > 1 ? <DetailField label="Shop" value={shops.find(({ id }) => id === shopId)?.shopName} /> : null) : shops.length > 1 || shop.error ? (
          <SelectField
            label="Shop"
            required
            placeholder="Choose the shop"
            {...shop}
            options={shops.map(({ id, shopName }) => ({ value: id, label: shopName }))}
            // What was seen of a product that is low was seen in the shop before.
            onChange={(chosen) => set((now) => ({ shopId: chosen, deliveryAddress: plants.find(({ id }) => id === chosen)?.address?.trim() ?? '', lines: now.lines.map(unseenLine) }))}
          />
        ) : null}
        <TextField label="Delivery address" {...field('deliveryAddress')} multiline />
        <DayField label="Order date" {...field('poDate')} max={companyToday()} />
        <SelectField label="Payment terms" placeholder="Choose the payment terms" {...field('paymentTerms')} options={withValue(TERMS, values.paymentTerms)} />
        <TextField label="Requested by" placeholder="Name" {...field('requisitioner')} />
        <SelectField label="Department" placeholder="Choose the department" {...field('department')} options={withValue(DEPARTMENTS, values.department)} />

        {isChange ? null : (
          <MarkedGroup error={useManualPoNumber ? undefined : field('poNumber').error}>
            <Subtitle>PO number</Subtitle>
            <ChoiceChips options={NUMBERS} value={useManualPoNumber ? 'manual' : 'auto'} disabled={locked} onChange={(mode) => set({ useManualPoNumber: mode === 'manual' })} />
            {useManualPoNumber ? <TextField placeholder="PO-0001" autoCapitalize="characters" autoCorrect={false} {...field('poNumber')} accessibilityLabel="PO number" /> : null}
          </MarkedGroup>
        )}
      </FormSection>

      <FormSection title="Shipping (PDF)">
        <SelectField label="Ship via" placeholder="Choose the carrier" {...field('shipVia')} options={withValue(CARRIERS, values.shipVia)} />
        <SelectField label="Delivery terms" placeholder="Choose the delivery terms" {...field('fob')} options={withValue(FOB, values.fob)} />
        <SelectField label="Shipping terms" placeholder="Choose the shipping terms" {...field('shippingTerms')} options={withValue(SHIPPING, values.shippingTerms)} />
      </FormSection>

      {isHidden('remarks') ? null : (
        <FormSection title={isAsked('remarks') ? 'Remarks *' : 'Remarks'}>
          <TextField {...field('remarks')} multiline placeholder={isAsked('remarks') ? 'Your company asks for these' : 'Optional notes…'} maxLength={500} accessibilityLabel="Remarks" />
        </FormSection>
      )}

      <FormSection title="Items">
        <MarkedGroup error={field('lines').error}>
          <PoLinesEditor
            lines={lines}
            onChange={field('lines').onChange}
            plantId={shopId}
            pricesIncludeTax={pricesIncludeTax}
            editable={!locked}
            newKey={() => `po-${firstKey}-${(made.current += 1)}`}
            errors={form.lineErrors('lines')}
            hidden={company.hidden}
            asksCategory={isAsked('lineCategory')}
            shipping={shipping}
            isFromQuote={isFromQuote}
          />
        </MarkedGroup>
      </FormSection>

      <CompanyFields own={company.own} stored={stored} value={values.own} onChange={(own) => set({ own })} errors={form.groupErrors('own')} disabled={locked} />
    </>
  );
}

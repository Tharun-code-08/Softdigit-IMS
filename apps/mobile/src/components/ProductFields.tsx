import type { ReactNode } from 'react';
import { StyleSheet } from 'react-native';
import { Beside } from '@/components/Beside';
import { CategoryField } from '@/components/CategoryField';
import { FormSection } from '@/components/FormSection';
import { HsnField } from '@/components/HsnField';
import { MarkedGroup, MoneyField, TextField, YesNoField } from '@/components/kit/Fields';
import { ChoiceChips } from '@/components/ShopChips';
import { Button, Muted } from '@/components/ui';
import { useBusinessTemplate, useCategories, useGstRules } from '@/hooks/use-catalogue';
import { suggestGst } from '@/lib/gst';
import { isAboveMrp, type ProductBasics, type ProductRules } from '@/lib/product-form';
import { colors, spacing } from '@/theme';

type Name = keyof ProductBasics;
/** The fields that a company can hide or ask for. */
type OfTheCompany = 'hsnCode' | 'brand' | 'materialGroup' | 'drawingReference';

/**
 * What a new product and a change have in common: name, category, prices, GST and the rest. The pages put around it what only one
 * of them has. The company's own fields follow in components/CompanyFields.
 */
export function ProductFields({ values, onChange, errorOf, disabled, rules, isNew, isShort = false, asksCost = false, afterName }: {
  values: ProductBasics;
  onChange: (more: Partial<ProductBasics>) => void;
  /** What is wrong with a field. */
  errorOf: (name: Name) => string | undefined;
  disabled: boolean;
  rules: ProductRules;
  /** The server picks the GST rate of a new product when none is chosen. */
  isNew: boolean;
  /** Only what is needed most, and what the company asks for. */
  isShort?: boolean;
  /** The purchase price stands in the short form too. */
  asksCost?: boolean;
  /** Such as the code and the unit. */
  afterName?: ReactNode;
}) {
  const { rates, company: { hidden, mandatory }, hasSerials } = rules;
  const categories = useCategories().data ?? [];
  const suggestion = suggestGst(useGstRules().data, { name: values.name, category: values.category, template: useBusinessTemplate() });
  const usualHsn = categories.find(({ name }) => name === values.category)?.defaultHsnCode;
  const errorOfField = (name: Name) => ({ error: errorOf(name), disabled });
  const isAsked = (name: OfTheCompany) => mandatory.has(name);
  /** In the short form also what is asked for or wrong, or nobody could put it right. */
  const shows = (name: Name) => !isShort || errorOf(name) !== undefined;
  const showsOfCompany = (name: OfTheCompany) => !hidden.has(name) && (shows(name) || isAsked(name));
  // Few shops use these two: on a new product they stand there only where they are asked for.
  const showsTechnical = (name: 'materialGroup' | 'drawingReference') => showsOfCompany(name) && (!isNew || isAsked(name) || errorOf(name) !== undefined);
  const labelOf = (label: string, name: OfTheCompany) => (isAsked(name) ? `${label} *` : label);
  const rateChoices = rates.map((rate) => ({ value: rate, label: `${rate}%` }));
  const isOtherRate = suggestion !== null && Number(values.gstRate) !== suggestion.rate && rates.includes(String(suggestion.rate));

  function rateText(): string {
    if (values.gstRate) return `GST ${values.gstRate}% will be saved.`;
    return suggestion ? `GST ${suggestion.rate}% is expected, from ${suggestion.why}. Pick a rate if that is wrong.` : 'The server picks the rate from the name and category. Pick one to choose it yourself.';
  }

  return (
    <>
      <TextField label="Name *" value={values.name} onChange={(name) => onChange({ name })} {...errorOfField('name')} placeholder="Blue gel pen 0.5" maxLength={200} />
      {afterName}
      <CategoryField value={values.category} onChange={(category) => onChange({ category })} {...errorOfField('category')} />

      <FormSection title="Price">
        <Beside>
          <MoneyField label="Selling price *" value={values.sellingPrice} onChange={(sellingPrice) => onChange({ sellingPrice })} {...errorOfField('sellingPrice')} />
          {shows('mrp') ? <MoneyField label="MRP" value={values.mrp} onChange={(mrp) => onChange({ mrp })} {...errorOfField('mrp')} hint="Printed on labels. Leave blank if the product has none." /> : null}
        </Beside>
        {isAboveMrp(values.sellingPrice, values.mrp) ? <Muted style={styles.warning}>The selling price is above the MRP. Check it before you sell this product.</Muted> : null}
        {asksCost || shows('purchasePrice') ? <MoneyField label="Purchase price" value={values.purchasePrice} onChange={(purchasePrice) => onChange({ purchasePrice })} {...errorOfField('purchasePrice')} /> : null}
      </FormSection>

      <FormSection title="GST">
        {shows('isTaxable') || !values.isTaxable ? <YesNoField label="Taxable" hint="Off for goods without GST." value={values.isTaxable} onChange={(isTaxable) => onChange({ isTaxable })} {...errorOfField('isTaxable')} /> : null}
        {values.isTaxable ? (
          <MarkedGroup error={errorOf('gstRate')}>
            {shows('gstRate') ? (
              <ChoiceChips
                options={isNew ? [{ value: '', label: suggestion ? `Suggested (${suggestion.rate}%)` : 'Suggested' }, ...rateChoices] : rateChoices}
                value={values.gstRate}
                onChange={(gstRate) => onChange({ gstRate })}
                disabled={disabled}
              />
            ) : null}
            {isNew ? <Muted>{rateText()}</Muted> : null}
            {!isNew && suggestion && isOtherRate ? (
              <>
                <Muted>{`GST ${suggestion.rate}% is expected, from ${suggestion.why}.`}</Muted>
                {disabled ? null : <Button label={`Use ${suggestion.rate}%`} variant="ghost" size="sm" fullWidth={false} onPress={() => onChange({ gstRate: String(suggestion.rate) })} />}
              </>
            ) : null}
          </MarkedGroup>
        ) : null}
        {showsOfCompany('hsnCode') ? (
          <HsnField
            value={values.hsnCode}
            onChange={(hsnCode) => onChange({ hsnCode })}
            {...errorOfField('hsnCode')}
            isRequired={isAsked('hsnCode')}
            name={values.name}
            usual={usualHsn ? { code: usualHsn, category: values.category } : null}
          />
        ) : null}
      </FormSection>

      {showsOfCompany('brand') || showsTechnical('materialGroup') || showsTechnical('drawingReference') || (hasSerials && shows('isSerialised')) ? (
        <FormSection title="More">
          {showsOfCompany('brand') ? <TextField label={labelOf('Brand', 'brand')} value={values.brand} onChange={(brand) => onChange({ brand })} {...errorOfField('brand')} maxLength={120} /> : null}
          {showsTechnical('materialGroup') ? <TextField label={labelOf('Material group', 'materialGroup')} value={values.materialGroup} onChange={(materialGroup) => onChange({ materialGroup })} {...errorOfField('materialGroup')} maxLength={120} /> : null}
          {showsTechnical('drawingReference') ? <TextField label={labelOf('Drawing reference', 'drawingReference')} value={values.drawingReference} onChange={(drawingReference) => onChange({ drawingReference })} {...errorOfField('drawingReference')} maxLength={120} /> : null}
          {hasSerials && shows('isSerialised') ? (
            <>
              <YesNoField label="Serialised" hint="Each unit has its own serial number, entered when it is received." value={values.isSerialised} onChange={(isSerialised) => onChange({ isSerialised })} {...errorOfField('isSerialised')} />
              <TextField label="Warranty (months)" value={values.warrantyMonths} onChange={(warrantyMonths) => onChange({ warrantyMonths })} {...errorOfField('warrantyMonths')} keyboardType="number-pad" maxLength={3} placeholder="None" />
            </>
          ) : null}
        </FormSection>
      ) : null}
    </>
  );
}

const styles = StyleSheet.create({ warning: { color: colors.warning, marginBottom: spacing.sm } });

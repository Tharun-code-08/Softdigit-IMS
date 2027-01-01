import { StyleSheet, Text } from 'react-native';
import { FormSection } from '@/components/FormSection';
import { DayField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { SelectField } from '@/components/SelectField';
import { ChoiceChips } from '@/components/ShopChips';
import type { BillTerm } from '@/hooks/use-supplier-bills';
import { colors, spacing, typography } from '@/theme';

/** What `form.field(name)` gives. */
type Field<V> = { value: V; onChange: (value: V) => void; error?: string; disabled: boolean };

const GST = [{ value: 'charged', label: 'Supplier charged GST' }, { value: 'rcm', label: 'Reverse charge' }] as const;

/** What stands on the supplier's own bill, and when it counts in the books. */
export function BillHeadFields({ number, supplierDate, billDate, billDateHint, reverseCharge }: {
  number: Field<string>;
  supplierDate: Field<string>;
  billDate: Field<string>;
  /** For a bill that can go without: which day it then has. */
  billDateHint?: string;
  reverseCharge: Field<boolean>;
}) {
  return (
    <>
      <TextField label="Supplier’s invoice number" {...number} placeholder="As printed on their bill" autoCapitalize="characters" autoCorrect={false} maxLength={60} />
      <DayField label="Supplier’s invoice date" isOptional {...supplierDate} />
      <DayField label="Bill date (in your books)" {...billDate} isOptional={billDateHint !== undefined} hint={billDateHint} />
      <MarkedGroup error={reverseCharge.error}>
        <Text style={styles.label}>GST</Text>
        <ChoiceChips options={GST} value={reverseCharge.value ? 'rcm' : 'charged'} onChange={(chosen) => reverseCharge.onChange(chosen === 'rcm')} disabled={reverseCharge.disabled} />
      </MarkedGroup>
    </>
  );
}

/** When it is to be paid. `terms`: those a bill can name, none while the books are not set up. */
export function BillTermsFields({ terms, chosen, dueDate, remarks, billDate }: { terms: readonly BillTerm[]; chosen: Field<string>; dueDate: Field<string>; remarks: Field<string>; billDate: string }) {
  return (
    <FormSection title="Terms and notes">
      {terms.length > 0 ? <SelectField label="Payment terms" {...chosen} placeholder="The supplier’s usual terms" options={[{ value: '', label: 'The supplier’s usual terms' }, ...terms.map(({ id, name }) => ({ value: id, label: name }))]} /> : null}
      <DayField label="Due date" isOptional {...dueDate} min={billDate || undefined} hint={terms.length > 0 ? 'Left out, it follows from the payment terms.' : undefined} />
      <TextField label="Remarks" {...remarks} multiline maxLength={500} />
    </FormSection>
  );
}

const styles = StyleSheet.create({ label: { fontSize: typography.size.sm, fontWeight: '600', color: colors.textSecondary, marginBottom: spacing.xs } });

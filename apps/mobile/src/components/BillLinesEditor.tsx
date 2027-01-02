import { useRef, useState } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { LineHeader } from '@/components/LineHeader';
import { SelectField } from '@/components/SelectField';
import { Button, Card, Input } from '@/components/ui';
import { useUndo } from '@/hooks/use-undo';
import type { BillAccount } from '@/hooks/use-supplier-bills';
import { newBillLine, type BillLineDraft } from '@/lib/documents/bill-lines';
import type { FieldErrors } from '@/lib/errors';
import { GST_RATES } from '@/lib/gst';
import { putBack, withoutLine } from '@/lib/kit/lines';
import { spacing } from '@/theme';

/** A field keeps this much room, times the size of the text: with large text they stand below each other. */
const FIELD_WIDTH = 120;
const RATES = GST_RATES.map((rate) => ({ value: rate, label: `${rate}%` }));

/** The lines of a supplier bill without a goods receipt: what each is for, the account it is charged to, and how much. */
export function BillLinesEditor({ lines, onChange, accounts, needsAccounts, editable, errors }: {
  lines: BillLineDraft[];
  onChange: (lines: BillLineDraft[]) => void;
  accounts: readonly BillAccount[];
  /** The books are active: every line names its account. */
  needsAccounts: boolean;
  editable: boolean;
  /** What is wrong in a line, by the server's names of the fields (BILL_LINE_MARKS). */
  errors: (index: number) => FieldErrors;
}) {
  const basis = { flexBasis: FIELD_WIDTH * useWindowDimensions().fontScale };
  const offerUndo = useUndo(editable);
  const latest = useRef({ lines, onChange });
  latest.current = { lines, onChange };
  const [firstKey] = useState(() => Date.now());
  const made = useRef(0);
  const options = accounts.map(({ id, code, name, rootType }) => ({ value: id, label: `${code} ${name}`, description: rootType === 'ASSET' ? 'Asset' : 'Expense' }));
  const update = (key: string, more: Partial<BillLineDraft>) => onChange(lines.map((line) => (line.key === key ? { ...line, ...more } : line)));
  function remove(line: BillLineDraft, index: number) {
    onChange(withoutLine(lines, line.key));
    offerUndo('Item removed', () => latest.current.onChange(putBack(latest.current.lines, line, index)));
  }

  return (
    <View>
      {lines.map((line, index) => {
        const { key, description, accountId, accountLabel, quantity, unitCost, gstRate } = line;
        const wrong = errors(index);
        // One that is no longer among the accounts still shows its name.
        const known = accountId && !options.some(({ value }) => value === accountId) ? [...options, { value: accountId, label: accountLabel }] : options;
        return (
          <Card key={key}>
            <LineHeader title={description || `Item ${index + 1}`} onRemove={editable ? () => remove(line, index) : undefined} />
            <Input label="What it is for" value={description} editable={editable} error={wrong.description} maxLength={300} placeholder="Such as electricity of the shop, October" onChangeText={(text) => update(key, { description: text })} accessibilityLabel={`What item ${index + 1} is for`} />
            {known.length > 0 || needsAccounts ? (
              <SelectField
                label={needsAccounts ? 'Charged to' : 'Charged to (optional)'}
                placeholder="Choose the account"
                value={accountId}
                options={needsAccounts ? known : [{ value: '', label: 'No account' }, ...known]}
                onChange={(chosen) => update(key, { accountId: chosen, accountLabel: known.find(({ value }) => value === chosen)?.label ?? '' })}
                disabled={!editable}
                error={wrong.accountId}
              />
            ) : null}
            <View style={styles.row}>
              <View style={[styles.field, basis]}>
                <Input label="Quantity" keyboardType="decimal-pad" value={quantity} editable={editable} error={wrong.quantity} onChangeText={(text) => update(key, { quantity: text })} accessibilityLabel={`Quantity, item ${index + 1}`} />
              </View>
              <View style={[styles.field, basis]}>
                <Input label="Amount each" keyboardType="decimal-pad" value={unitCost} editable={editable} error={wrong.unitCost} onChangeText={(text) => update(key, { unitCost: text })} accessibilityLabel={`Amount each, item ${index + 1}`} />
              </View>
            </View>
            <SelectField label="GST rate" value={gstRate} options={RATES} onChange={(chosen) => update(key, { gstRate: chosen })} disabled={!editable} error={wrong.gstRate} />
          </Card>
        );
      })}
      {editable ? <Button label="Add an item" variant="secondary" icon="add" onPress={() => onChange([...lines, newBillLine(`l-${firstKey}-${(made.current += 1)}`)])} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  field: { flexGrow: 1, flexShrink: 1 },
});

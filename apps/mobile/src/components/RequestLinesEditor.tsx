import { useRef } from 'react';
import { StyleSheet, View } from 'react-native';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { Card, Input, Muted } from '@/components/ui';
import { useUndo } from '@/hooks/use-undo';
import type { FieldErrors } from '@/lib/errors';
import { addRequestLine, withLineBack, withoutProduct, type RequestLine } from '@/lib/material-request';
import { colors, spacing } from '@/theme';

/** The products of a material request, each with its quantity and an optional note. */
export function RequestLinesEditor({ lines, onChange, shopId, editable, errors }: {
  lines: RequestLine[];
  onChange: (lines: RequestLine[]) => void;
  shopId: string;
  editable: boolean;
  /** What the server said against a line, by its names of the fields (REQUEST_LINE_MARKS). */
  errors: (index: number) => FieldErrors;
}) {
  const offerUndo = useUndo(editable);
  const latest = useRef({ lines, onChange });
  latest.current = { lines, onChange };
  const update = (productId: string, more: Partial<RequestLine>) => onChange(lines.map((line) => (line.productId === productId ? { ...line, ...more } : line)));
  function remove(line: RequestLine, index: number) {
    onChange(withoutProduct(lines, line.productId));
    offerUndo('Line removed', () => latest.current.onChange(withLineBack(latest.current.lines, line, index)));
  }

  return (
    <View style={styles.lines}>
      {lines.map((line, index) => {
        const { productId, label, uom, quantity, notes } = line;
        const wrong = errors(index);
        return (
          <Card key={productId} style={styles.line}>
            <LineHeader title={`${index + 1}. ${label}`} onRemove={editable ? () => remove(line, index) : undefined} />
            {wrong.productId ? <Muted style={styles.wrong}>{wrong.productId}</Muted> : null}
            <Input label={uom ? `Quantity (${uom})` : 'Quantity'} keyboardType="decimal-pad" value={quantity} editable={editable} error={wrong.quantity} onChangeText={(text) => update(productId, { quantity: text })} accessibilityLabel={`Quantity, line ${index + 1}`} />
            <Input label="Note" placeholder="Optional" value={notes ?? ''} editable={editable} error={wrong.notes} maxLength={300} onChangeText={(text) => update(productId, { notes: text })} accessibilityLabel={`Note, line ${index + 1}`} />
          </Card>
        );
      })}
      {editable ? <ProductPicker shopId={shopId || undefined} placeholder="Add product: search by code or name" onPick={(product) => onChange(addRequestLine(lines, product))} /> : null}
    </View>
  );
}

const styles = StyleSheet.create({ lines: { gap: spacing.sm }, line: { marginBottom: 0 }, wrong: { color: colors.danger } });

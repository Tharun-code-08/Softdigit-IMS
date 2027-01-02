import { StyleSheet, View } from 'react-native';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { Card, Input, Muted } from '@/components/ui';
import { useScanLines } from '@/hooks/use-scan-lines';
import { useUndo } from '@/hooks/use-undo';
import type { FieldErrors } from '@/lib/errors';
import { addRequestLine, withLineBack, withoutProduct, withScanned, type RequestLine } from '@/lib/material-request';
import { colors, spacing } from '@/theme';

/** The products of a material request, each with its quantity and an optional note. They are searched or scanned. */
export function RequestLinesEditor({ lines, onChange, shopId, editable, errors }: {
  lines: RequestLine[];
  /** What becomes of the lines as they are then: scans come faster than the form is drawn. */
  onChange: (more: (now: RequestLine[]) => RequestLine[]) => void;
  shopId: string;
  editable: boolean;
  /** What the server said against a line, by its names of the fields (REQUEST_LINE_MARKS). */
  errors: (index: number) => FieldErrors;
}) {
  const offerUndo = useUndo(editable);
  const update = (productId: string, more: Partial<RequestLine>) => onChange((now) => now.map((line) => (line.productId === productId ? { ...line, ...more } : line)));
  function remove(line: RequestLine, index: number) {
    onChange((now) => withoutProduct(now, line.productId));
    offerUndo('Line removed', () => onChange((now) => withLineBack(now, line, index)));
  }
  const scan = useScanLines({
    shopId,
    where: 'request',
    title: 'Scan what is needed',
    onAdd: (product, quantity, words) => {
      onChange((now) => withScanned(now, product, quantity));
      return { message: `✓ ${words}`, tone: 'success' };
    },
  });

  return (
    <View style={styles.lines}>
      {scan.problem ? <Muted style={styles.wrong}>{scan.problem}</Muted> : null}
      {lines.map((line, index) => {
        const { productId, label, uom, quantity, notes, onTheWay = 0 } = line;
        const wrong = errors(index);
        return (
          <Card key={productId} style={styles.line}>
            <LineHeader title={`${index + 1}. ${label}`} detail={onTheWay > 0 ? `${onTheWay} on the way` : null} onRemove={editable ? () => remove(line, index) : undefined} />
            {wrong.productId ? <Muted style={styles.wrong}>{wrong.productId}</Muted> : null}
            <Input label={uom ? `Quantity (${uom})` : 'Quantity'} keyboardType="decimal-pad" value={quantity} editable={editable} error={wrong.quantity} onChangeText={(text) => update(productId, { quantity: text })} accessibilityLabel={`Quantity, line ${index + 1}`} />
            <Input label="Note" placeholder="Optional" value={notes ?? ''} editable={editable} error={wrong.notes} maxLength={300} onChangeText={(text) => update(productId, { notes: text })} accessibilityLabel={`Note, line ${index + 1}`} />
          </Card>
        );
      })}
      {editable ? (
        <>
          {scan.button}
          <ProductPicker shopId={shopId || undefined} placeholder="Add product: search by code or name" onPick={(product) => onChange((now) => addRequestLine(now, product))} />
        </>
      ) : null}
      {scan.scanner}
      {scan.sheet}
    </View>
  );
}

const styles = StyleSheet.create({ lines: { gap: spacing.sm }, line: { marginBottom: 0 }, wrong: { color: colors.danger } });

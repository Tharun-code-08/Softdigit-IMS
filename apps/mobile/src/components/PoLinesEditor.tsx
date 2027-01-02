import { useRef } from 'react';
import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { LineHeader } from '@/components/LineHeader';
import { ProblemText } from '@/components/ProblemText';
import { ProductPicker } from '@/components/ProductPicker';
import { Button, Card, Input, Muted, Subtitle } from '@/components/ui';
import { useUndo } from '@/hooks/use-undo';
import type { FieldErrors } from '@/lib/errors';
import { formatMoney } from '@/lib/format';
import { putBack, withoutLine } from '@/lib/kit/lines';
import { lineAmounts, lineFromProduct, lineStockText, orderTotals, serviceLine, type PoLineDraft } from '@/lib/po-form';
import { colors, spacing, typography } from '@/theme';

/** A field keeps this much room, times the size of the text: with large text they stand below each other. */
const FIELD_WIDTH = 120;
const NONE: ReadonlySet<string> = new Set();

/**
 * The lines of a purchase order, with the web's columns: product, stock, description, quantity, unit, rate, GST % and
 * line total. Each line is a card, and the sums of the order are below.
 */
export function PoLinesEditor({
  lines,
  onChange,
  plantId,
  pricesIncludeTax,
  editable = true,
  newKey,
  errors,
  hidden = NONE,
  asksCategory = false,
  shipping = 0,
  isFromQuote = false,
}: {
  lines: PoLineDraft[];
  onChange: (lines: PoLineDraft[]) => void;
  /** The shop that the goods go to: its stock and minimum are shown, and the product search is for it. */
  plantId: string;
  pricesIncludeTax: boolean;
  editable?: boolean;
  newKey: () => string;
  /** What the server said against a line, by its names of the fields (PO_LINE_MARKS). */
  errors?: (index: number) => FieldErrors;
  /** Fields that the company has hidden. Without a description there is no line for a service. */
  hidden?: ReadonlySet<string>;
  /** The company asks for the category of each line, so it has a field. */
  asksCategory?: boolean;
  /** The shipping amount of a saved order. It is changed on the website. */
  shipping?: number;
  /** Made from a supplier's quote: lines can be taken out, and none added, as each belongs to one of the quote request. */
  isFromQuote?: boolean;
}) {
  const basis = { flexBasis: FIELD_WIDTH * useWindowDimensions().fontScale };
  const offerUndo = useUndo(editable);
  const latest = useRef({ lines, onChange });
  latest.current = { lines, onChange };
  const update = (key: string, patch: Partial<PoLineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const totals = orderTotals(lines, pricesIncludeTax);
  function remove(line: PoLineDraft, index: number) {
    onChange(withoutLine(lines, line.key));
    offerUndo('Line removed', () => latest.current.onChange(putBack(latest.current.lines, line, index)));
  }

  return (
    <View>
      {lines.map((line, index) => {
        const amounts = lineAmounts(line, pricesIncludeTax);
        const wrong = errors?.(index) ?? {};
        return (
          <Card key={line.key}>
            <LineHeader
              title={`${index + 1}. ${line.label}`}
              detail={[lineStockText(line), line.most === undefined ? null : `${line.most} ${line.uom} left to order`].filter(Boolean).join(' · ') || null}
              onRemove={editable ? () => remove(line, index) : undefined}
            />
            {wrong.productId ? <ProblemText>{wrong.productId}</ProblemText> : null}
            {hidden.has('lineDescription') ? null : (
              <Input
                label={line.productId ? 'Description' : 'Description *'}
                value={line.lineDescription}
                error={wrong.lineDescription}
                editable={editable}
                placeholder={line.productId ? 'Description' : 'What is it for? e.g. Freight'}
                onChangeText={(lineDescription) => update(line.key, { lineDescription })}
                accessibilityLabel={`Description, line ${index + 1}`}
              />
            )}
            {asksCategory || wrong.lineCategory ? (
              <Input label="Line category *" value={line.lineCategory} error={wrong.lineCategory} editable={editable} onChangeText={(lineCategory) => update(line.key, { lineCategory })} accessibilityLabel={`Category, line ${index + 1}`} />
            ) : null}
            <View style={styles.row}>
              <View style={[styles.field, basis]}>
                <Input
                  label="Quantity"
                  keyboardType="decimal-pad"
                  value={line.orderQty}
                  error={wrong.orderQty}
                  editable={editable}
                  onChangeText={(orderQty) => update(line.key, { orderQty })}
                  accessibilityLabel={`Order quantity, line ${index + 1}`}
                />
              </View>
              <View style={[styles.field, basis]}>
                <Input label="Unit" value={line.uom} error={wrong.uom} editable={false} placeholder="—" accessibilityLabel={`Unit, line ${index + 1}`} />
              </View>
            </View>
            <View style={styles.row}>
              <View style={[styles.field, basis]}>
                <Input
                  label="Rate"
                  keyboardType="decimal-pad"
                  value={line.rate}
                  error={wrong.rate}
                  editable={editable}
                  onChangeText={(rate) => update(line.key, { rate })}
                  accessibilityLabel={`Rate, line ${index + 1}`}
                />
              </View>
              <View style={[styles.field, basis]}>
                <Input
                  label="GST %"
                  keyboardType="decimal-pad"
                  value={line.nonTaxable ? '0' : line.taxPercent}
                  error={wrong.taxPercent}
                  editable={editable && !line.nonTaxable}
                  placeholder={line.nonTaxable ? 'Fixed at 0' : '0'}
                  onChangeText={(taxPercent) => update(line.key, { taxPercent })}
                  accessibilityLabel={`Tax percent, line ${index + 1}`}
                />
              </View>
            </View>
            <View style={styles.total} accessible>
              <Muted>Line total</Muted>
              <Text style={styles.money}>{formatMoney(amounts.lineTotal)}</Text>
            </View>
          </Card>
        );
      })}

      {editable && !isFromQuote ? (
        <>
          <Subtitle>Add an item</Subtitle>
          <ProductPicker
            shopId={plantId || undefined}
            placeholder="Search products by code or name"
            onPick={(product) => {
              const existing = lines.find((l) => l.productId === product.id);
              if (existing) {
                // The same product again adds to its line, as on the goods receipt.
                update(existing.key, { orderQty: String((Number(existing.orderQty) || 0) + 1) });
                return;
              }
              onChange([...lines, lineFromProduct(product, plantId, newKey())]);
            }}
          />
          {hidden.has('lineDescription') ? null : <Button label="Add a service line" variant="secondary" icon="add" onPress={() => onChange([...lines, serviceLine(newKey())])} />}
        </>
      ) : null}

      <Card>
        <TotalRow label="Before GST" value={totals.subtotal} />
        <TotalRow label="GST" value={totals.taxTotal} />
        {shipping > 0 ? <TotalRow label="Shipping" value={shipping} /> : null}
        <TotalRow label="Total" value={totals.grandTotal + shipping} strong />
        {pricesIncludeTax ? <Muted>Rates include GST (MRP pricing): the GST is worked out of them.</Muted> : null}
      </Card>
    </View>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <View style={styles.total} accessible>
      <Text style={[styles.totalLabel, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.money, strong && styles.strong]}>{formatMoney(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  field: { flexGrow: 1, flexShrink: 1 },
  // With large text the amount goes below its words.
  total: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm, justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 },
  totalLabel: { fontSize: typography.size.base, color: colors.text },
  money: { fontSize: typography.size.base, color: colors.text, fontVariant: ['tabular-nums'] },
  strong: { fontWeight: typography.weight.semibold as '600', fontSize: typography.size.lg },
});

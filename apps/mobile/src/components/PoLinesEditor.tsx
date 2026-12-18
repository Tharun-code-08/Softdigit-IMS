import { StyleSheet, Text, View } from 'react-native';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { Button, Card, Input, Muted, Subtitle } from '@/components/ui';
import { formatMoney } from '@/lib/format';
import { lineAmounts, lineFromProduct, orderTotals, serviceLine, type PoLineDraft } from '@/lib/po-form';
import { colors, spacing, typography } from '@/theme';

/**
 * The lines of a purchase order, with the web's columns: Product, Stock, Description, Order Qty, UOM, Rate, GST %,
 * Line Total. Each line is a card; the order's Subtotal (Excl. GST), GST / Tax and Gross Amount are below.
 */
export function PoLinesEditor({
  lines,
  onChange,
  plantId,
  pricesIncludeTax,
  editable = true,
  newKey,
}: {
  lines: PoLineDraft[];
  onChange: (lines: PoLineDraft[]) => void;
  /** The delivery plant: its stock and minimum are shown, and the product search is for it. */
  plantId: string;
  pricesIncludeTax: boolean;
  editable?: boolean;
  newKey: () => string;
}) {
  const update = (key: string, patch: Partial<PoLineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  const totals = orderTotals(lines, pricesIncludeTax);

  return (
    <View>
      {lines.map((line, index) => {
        const amounts = lineAmounts(line, pricesIncludeTax);
        return (
          <Card key={line.key}>
            <LineHeader
              title={`${index + 1}. ${line.label}`}
              detail={line.productId ? `Stock ${line.currentStock}${line.minStock > 0 ? ` · minimum ${line.minStock}` : ''}` : null}
              onRemove={editable ? () => onChange(lines.filter((l) => l.key !== line.key)) : undefined}
            />
            <Input
              label={line.productId ? 'Description' : 'Description *'}
              value={line.lineDescription}
              editable={editable}
              placeholder={line.productId ? 'Description' : 'What is it for? e.g. Freight'}
              onChangeText={(lineDescription) => update(line.key, { lineDescription })}
              accessibilityLabel={`Description, line ${index + 1}`}
            />
            <View style={styles.row}>
              <View style={styles.field}>
                <Input
                  label="Order Qty"
                  keyboardType="decimal-pad"
                  value={line.orderQty}
                  editable={editable}
                  onChangeText={(orderQty) => update(line.key, { orderQty })}
                  accessibilityLabel={`Order quantity, line ${index + 1}`}
                />
              </View>
              <View style={styles.field}>
                <Input label="UOM" value={line.uom} editable={false} placeholder="—" accessibilityLabel={`Unit, line ${index + 1}`} />
              </View>
            </View>
            <View style={styles.row}>
              <View style={styles.field}>
                <Input
                  label="Rate"
                  keyboardType="decimal-pad"
                  value={line.rate}
                  editable={editable}
                  onChangeText={(rate) => update(line.key, { rate })}
                  accessibilityLabel={`Rate, line ${index + 1}`}
                />
              </View>
              <View style={styles.field}>
                <Input
                  label="GST %"
                  keyboardType="decimal-pad"
                  value={line.nonTaxable ? '0' : line.taxPercent}
                  editable={editable && !line.nonTaxable}
                  placeholder={line.nonTaxable ? 'Fixed at 0' : '0'}
                  onChangeText={(taxPercent) => update(line.key, { taxPercent })}
                  accessibilityLabel={`Tax percent, line ${index + 1}`}
                />
              </View>
            </View>
            <View style={styles.total}>
              <Muted>Line Total</Muted>
              <Text style={styles.money}>{formatMoney(amounts.lineTotal)}</Text>
            </View>
          </Card>
        );
      })}

      {editable ? (
        <>
          <Subtitle>Add Item</Subtitle>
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
          <Button label="Add a service line" variant="secondary" icon="add" onPress={() => onChange([...lines, serviceLine(newKey())])} />
        </>
      ) : null}

      <Card>
        <TotalRow label="Subtotal (Excl. GST)" value={totals.subtotal} />
        <TotalRow label="GST / Tax" value={totals.taxTotal} />
        <TotalRow label="Gross Amount" value={totals.grandTotal} strong />
        {pricesIncludeTax ? <Muted>Rates include GST (MRP pricing): the GST is worked out of them.</Muted> : null}
      </Card>
    </View>
  );
}

function TotalRow({ label, value, strong }: { label: string; value: number; strong?: boolean }) {
  return (
    <View style={styles.total}>
      <Text style={[styles.totalLabel, strong && styles.strong]}>{label}</Text>
      <Text style={[styles.money, strong && styles.strong]}>{formatMoney(value)}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
  total: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', paddingVertical: 2 },
  totalLabel: { fontSize: typography.size.base, color: colors.text },
  money: { fontSize: typography.size.base, color: colors.text, fontVariant: ['tabular-nums'] },
  strong: { fontWeight: typography.weight.semibold as '600', fontSize: typography.size.lg },
});

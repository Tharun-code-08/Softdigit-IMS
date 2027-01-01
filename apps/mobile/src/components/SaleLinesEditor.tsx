import { StyleSheet, View } from 'react-native';
import { ChoiceChips } from '@/components/ShopChips';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { Button, Card, Input, Muted, Subtitle } from '@/components/ui';
import { addProductLine, freeLine, GST_RATES, type SaleLineDraft } from '@/lib/documents/sale-lines';
import { spacing } from '@/theme';

/**
 * The lines of an invoice or credit note: products found by search, or lines without a product (a service, a
 * charge). Price and GST are left to the server unless typed (mobile 2.4).
 */
export function SaleLinesEditor({
  lines,
  onChange,
  shopId,
  editable = true,
  newKey,
  title = 'Lines',
  products = true,
  freeLines = true,
  discounts = true,
  priceKind = 'selling',
  rates,
}: {
  lines: SaleLineDraft[];
  onChange: (lines: SaleLineDraft[]) => void;
  shopId?: string;
  editable?: boolean;
  /** A fresh key for a line without a product. */
  newKey: () => string;
  title?: string;
  /** Offer the product search (a credit note starts from its invoice's lines instead). */
  products?: boolean;
  /** Offer lines without a product (an order or quotation has products only). */
  freeLines?: boolean;
  /** Offer a discount per line (a quotation has none). */
  discounts?: boolean;
  /** Which price fills a new product line: selling (sales) or purchase (a purchase order). */
  priceKind?: 'selling' | 'purchase';
  /** The server's price for lines with none typed, by line key (orders and quotes with price lists). */
  rates?: Record<string, number>;
}) {
  const update = (key: string, patch: Partial<SaleLineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));

  return (
    <View>
      <Subtitle>{`${title} (${lines.length})`}</Subtitle>
      {lines.map((line) => (
        <Card key={line.key}>
          <LineHeader title={line.productId ? line.label : line.label || 'Line without a product'} onRemove={editable ? () => onChange(lines.filter((l) => l.key !== line.key)) : undefined} />
          {line.productId ? null : (
            <Input label="What it is for" value={line.label} editable={editable} onChangeText={(label) => update(line.key, { label })} placeholder="e.g. Installation" />
          )}
          <View style={styles.row}>
            <View style={styles.field}>
              <Input
                label={line.uom ? `Quantity (${line.uom})` : 'Quantity'}
                keyboardType="decimal-pad"
                value={line.quantity}
                editable={editable}
                onChangeText={(quantity) => update(line.key, { quantity })}
                accessibilityLabel={`Quantity for ${line.label || 'line'}`}
              />
            </View>
            <View style={styles.field}>
              <Input
                label="Price"
                keyboardType="decimal-pad"
                value={line.unitPrice}
                editable={editable}
                placeholder={line.productId ? (rates?.[line.key] !== undefined ? String(rates[line.key]) : (line.defaultPrice ?? 'Usual price')) : ''}
                onChangeText={(unitPrice) => update(line.key, { unitPrice })}
                accessibilityLabel={`Price for ${line.label || 'line'}`}
              />
            </View>
            {discounts ? (
            <View style={styles.field}>
              <Input
                label="Discount"
                keyboardType="decimal-pad"
                value={line.discount}
                editable={editable}
                placeholder="0"
                onChangeText={(discount) => update(line.key, { discount })}
                accessibilityLabel={`Discount for ${line.label || 'line'}`}
              />
            </View>
            ) : null}
          </View>
          {line.productId ? (
            <Muted>{line.fromInvoice ? `GST ${line.gstRate}% as on the invoice.` : 'GST as set for this product.'}</Muted>
          ) : line.fromInvoice ? (
            <Muted>{`GST ${line.gstRate}% as on the invoice.`}</Muted>
          ) : (
            <>
              <Muted>GST rate</Muted>
              <ChoiceChips
                options={GST_RATES.map((rate) => ({ value: rate, label: `${rate}%` }))}
                value={line.gstRate as (typeof GST_RATES)[number] | ''}
                onChange={(gstRate) => update(line.key, { gstRate })}
                disabled={!editable}
              />
            </>
          )}
        </Card>
      ))}
      {editable ? (
        <>
          {products ? (
            <>
              <Subtitle>Add a product</Subtitle>
              <ProductPicker shopId={shopId} onPick={(product) => onChange(addProductLine(lines, product, priceKind))} />
            </>
          ) : null}
          {freeLines ? <Button label="Add a line without a product" variant="secondary" icon="add" onPress={() => onChange([...lines, freeLine(newKey())])} /> : null}
        </>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', gap: spacing.sm },
  field: { flex: 1 },
});

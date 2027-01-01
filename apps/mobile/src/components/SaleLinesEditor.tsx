import { useRef } from 'react';
import { StyleSheet, useWindowDimensions, View } from 'react-native';
import { ChoiceChips } from '@/components/ShopChips';
import { LineHeader } from '@/components/LineHeader';
import { ProductPicker } from '@/components/ProductPicker';
import { Button, Card, Input, Muted, Subtitle } from '@/components/ui';
import { useGstRates } from '@/hooks/use-catalogue';
import { useUndo } from '@/hooks/use-undo';
import { addProductLine, freeLine, type SaleLineDraft } from '@/lib/documents/sale-lines';
import type { FieldErrors } from '@/lib/errors';
import { putBack, withoutLine } from '@/lib/kit/lines';
import { colors, spacing } from '@/theme';

/** A field keeps this much room, times the size of the text: with large text they stand below each other. */
const FIELD_WIDTH = 90;

/** Where the GST of a line with a product comes from. */
function gstWords({ fromInvoice, gstRate, isFree, taxes }: SaleLineDraft): string {
  if (fromInvoice) return `GST ${gstRate}% as on the invoice.`;
  const gst = taxes ? `GST ${Number((taxes.cgstRate + taxes.sgstRate + taxes.igstRate).toFixed(4))}% as it was saved.` : 'GST as set for this product.';
  return isFree ? `A free line a pricing rule gives. ${gst}` : gst;
}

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
  errors,
}: {
  lines: SaleLineDraft[];
  onChange: (lines: SaleLineDraft[]) => void;
  shopId?: string;
  editable?: boolean;
  /** A fresh key for a line without a product. Left out where there are none of those. */
  newKey?: () => string;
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
  /** What the server said against a line, by its names of the fields (SALE_LINE_MARKS). */
  errors?: (index: number) => FieldErrors;
}) {
  const basis = { flexBasis: FIELD_WIDTH * useWindowDimensions().fontScale };
  const offerUndo = useUndo(editable);
  const latest = useRef({ lines, onChange });
  latest.current = { lines, onChange };
  const update = (key: string, patch: Partial<SaleLineDraft>) => onChange(lines.map((l) => (l.key === key ? { ...l, ...patch } : l)));
  function remove(line: SaleLineDraft, index: number) {
    onChange(withoutLine(lines, line.key));
    offerUndo('Line removed', () => latest.current.onChange(putBack(latest.current.lines, line, index)));
  }

  return (
    <View>
      <Subtitle>{`${title} (${lines.length})`}</Subtitle>
      {lines.map((line, index) => {
        const wrong = errors?.(index) ?? {};
        const gst = wrong.gstRate ?? wrong.taxRate;
        return (
          <Card key={line.key}>
            <LineHeader title={line.productId ? line.label : line.label || 'Line without a product'} onRemove={editable ? () => remove(line, index) : undefined} />
            {wrong.productId ? <Muted style={styles.wrong}>{wrong.productId}</Muted> : null}
            {line.productId ? null : (
              <Input label="What it is for" value={line.label} error={wrong.description} editable={editable} onChangeText={(label) => update(line.key, { label })} placeholder="e.g. Installation" />
            )}
            <View style={styles.row}>
              <View style={[styles.field, basis]}>
                <Input
                  label={line.uom ? `Quantity (${line.uom})` : 'Quantity'}
                  keyboardType="decimal-pad"
                  value={line.quantity}
                  error={wrong.quantity}
                  editable={editable}
                  onChangeText={(quantity) => update(line.key, { quantity })}
                  accessibilityLabel={`Quantity for ${line.label || 'line'}`}
                />
              </View>
              <View style={[styles.field, basis]}>
                <Input
                  label="Price"
                  keyboardType="decimal-pad"
                  value={line.unitPrice}
                  error={wrong.unitPrice}
                  editable={editable && !line.isFree}
                  placeholder={line.productId ? (rates?.[line.key] !== undefined ? String(rates[line.key]) : (line.defaultPrice ?? 'Usual price')) : ''}
                  onChangeText={(unitPrice) => update(line.key, { unitPrice })}
                  accessibilityLabel={`Price for ${line.label || 'line'}`}
                />
              </View>
              {discounts && !line.isFree ? (
                <View style={[styles.field, basis]}>
                  <Input
                    label="Discount"
                    keyboardType="decimal-pad"
                    value={line.discount}
                    error={wrong.discountAmount}
                    editable={editable}
                    placeholder="0"
                    onChangeText={(discount) => update(line.key, { discount })}
                    accessibilityLabel={`Discount for ${line.label || 'line'}`}
                  />
                </View>
              ) : null}
            </View>
            {line.productId || line.fromInvoice ? (
              <Muted>{gstWords(line)}</Muted>
            ) : (
              <GstRate value={line.gstRate} onChange={(gstRate) => update(line.key, { gstRate })} disabled={!editable} />
            )}
            {gst ? <Muted style={styles.wrong}>{gst}</Muted> : null}
          </Card>
        );
      })}
      {editable ? (
        <>
          {products ? (
            <>
              <Subtitle>Add a product</Subtitle>
              <ProductPicker shopId={shopId} onPick={(product) => onChange(addProductLine(lines, product, priceKind))} />
            </>
          ) : null}
          {freeLines && newKey ? <Button label="Add a line without a product" variant="secondary" icon="add" onPress={() => onChange([...lines, freeLine(newKey())])} /> : null}
        </>
      ) : null}
    </View>
  );
}

/** For a line without a product: every rate that the server takes. */
function GstRate({ value, onChange, disabled }: { value: string; onChange: (rate: string) => void; disabled: boolean }) {
  const rates = useGstRates();
  return (
    <>
      <Muted>GST rate</Muted>
      <ChoiceChips options={rates.map((rate) => ({ value: rate, label: `${rate}%` }))} value={value} onChange={onChange} disabled={disabled} />
    </>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  field: { flexGrow: 1, flexShrink: 1 },
  wrong: { color: colors.danger },
});

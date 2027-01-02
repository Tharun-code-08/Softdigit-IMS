import { useRef } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import type { FieldOf } from '@/components/forms/field-of';
import { ChoiceField, MarkedGroup, TextField } from '@/components/kit/Fields';
import { ProductPicker } from '@/components/ProductPicker';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card, Muted, Subtitle } from '@/components/ui';
import { useProductsOf } from '@/hooks/use-product-facts';
import { useScanLines } from '@/hooks/use-scan-lines';
import { useSerialsOn } from '@/hooks/use-serials';
import { DAMAGE_REASONS, isOtherReason, scannedDamage, withGoods, type DamageGoods } from '@/lib/damage-form';
import { knownStock, type Product } from '@/lib/product-record';
import { parseQuantity } from '@/lib/quantity';
import { colors, spacing, typography } from '@/theme';

const REASONS = DAMAGE_REASONS.map((reason) => ({ value: reason as string, title: reason }));

/** What a new damage report and the change of one have in common: one product, how much of it, and why. */
export function DamageFields({ shopId, product, quantity, serials, reason, otherReason, remarks, locked, onGoods }: {
  shopId: string;
  product: FieldOf<Product | null>;
  quantity: FieldOf<string>;
  serials: FieldOf<string[]>;
  reason: FieldOf<string>;
  otherReason: FieldOf<string>;
  remarks: FieldOf<string>;
  locked: boolean;
  /** Another product, or none yet, which takes the serial numbers of the one before away. */
  onGoods: (goods: DamageGoods) => void;
}) {
  const serialsOn = useSerialsOn();
  const chosen = product.value;
  // A scan, and a saved report, say nothing of the stock. It is null while nobody knows it.
  const isUnknown = chosen !== null && knownStock(chosen, shopId) === null;
  const known = useProductsOf(isUnknown ? [chosen.id] : []);
  const counted = chosen && isUnknown ? known.get(chosen.id) : chosen;
  const held = counted ? knownStock(counted, shopId) : null;
  // The phone's figure may be old, and the server checks the stock.
  const isShort = held !== null && parseQuantity(quantity.value) > held;
  /** What the box that was scanned last has put into the quantity. */
  const ofBox = useRef<string | null>(null);
  function take(goods: DamageGoods) {
    onGoods(withGoods(goods, quantity.value, ofBox.current));
    ofBox.current = goods.quantity ?? null;
  }
  const scan = useScanLines({
    shopId,
    where: 'damage',
    title: 'Scan what is damaged',
    once: true,
    onAdd: (scanned, pieces, words) => {
      take(scannedDamage(scanned, pieces));
      return { message: `✓ ${words}`, tone: 'success' };
    },
  });

  return (
    <>
      <MarkedGroup error={product.error}>
        <Subtitle>Product</Subtitle>
        {chosen ? (
          <Card>
            <Text style={styles.name}>{chosen.description}</Text>
            <Muted>{held === null ? chosen.productCode : `${chosen.productCode} · In stock: ${held} ${chosen.uom}`}</Muted>
            {locked ? null : <Button label="Change product" variant="secondary" size="sm" onPress={() => take({ product: null, serials: [] })} />}
          </Card>
        ) : locked ? null : (
          <>
            {scan.problem ? <Muted style={styles.problem}>{scan.problem}</Muted> : null}
            {shopId ? <View style={styles.scan}>{scan.button}</View> : null}
            <ProductPicker shopId={shopId || undefined} onPick={(picked) => take({ product: picked, serials: [] })} />
          </>
        )}
      </MarkedGroup>

      <TextField label={`Damaged quantity${chosen ? ` (${chosen.uom})` : ''}`} keyboardType="decimal-pad" {...quantity} hint={isShort && chosen ? `This phone shows only ${held} ${chosen.uom} in stock here.` : undefined} />
      {chosen && serialsOn && chosen.isSerialised ? (
        <MarkedGroup error={serials.error}>
          <SerialLineButton label={chosen.productCode} quantity={quantity.value} mode="out" productId={chosen.id} shopId={shopId || undefined} value={serials.value} onChange={serials.onChange} disabled={locked} />
        </MarkedGroup>
      ) : null}

      <ChoiceField label="Reason" {...reason} choices={REASONS} />
      {isOtherReason(reason.value) ? <TextField label="What happened?" {...otherReason} /> : null}
      <TextField label="Remarks (optional)" multiline {...remarks} />

      {scan.scanner}
      {scan.sheet}
    </>
  );
}

const styles = StyleSheet.create({
  name: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  scan: { marginBottom: spacing.md },
  problem: { color: colors.danger, marginBottom: spacing.sm },
});

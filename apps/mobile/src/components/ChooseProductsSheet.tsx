import { StyleSheet, View } from 'react-native';
import { Item, Words } from '@/components/kit/Parts';
import { Sheet } from '@/components/kit/Sheet';
import { ProductPicker } from '@/components/ProductPicker';
import { Button, Muted } from '@/components/ui';
import { useScanLines, type Said } from '@/hooks/use-scan-lines';
import { useUndo } from '@/hooks/use-undo';
import { MOST_CHOSEN, withProducts, type ChosenProduct } from '@/lib/count-form';
import { colors, spacing } from '@/theme';

type Found = { id: string; productCode: string; description: string };

/** Choosing the products of a count: searched for or scanned, with all that are chosen below. It is there only while it is open. */
export function ChooseProductsSheet({ shopId, chosen, onChange, onClose }: {
  shopId: string;
  chosen: readonly ChosenProduct[];
  /** With what is chosen right now, as scans come between two renders. */
  onChange: (apply: (now: readonly ChosenProduct[]) => ChosenProduct[]) => void;
  onClose: () => void;
}) {
  const offerUndo = useUndo(true);
  const isFull = chosen.length >= MOST_CHOSEN;
  function add({ id, productCode, description }: Found): Said {
    if (chosen.some((product) => product.id === id)) return { message: `${productCode} is chosen already`, tone: 'info' };
    if (isFull) return { message: `One count takes ${MOST_CHOSEN} chosen products. Count the rest in another one.`, tone: 'error', stays: true };
    onChange((now) => withProducts(now, [{ id, code: productCode, name: description }]));
    return { message: `✓ ${productCode}`, tone: 'success' };
  }
  const scan = useScanLines({ shopId, where: 'count', title: 'Scan items to choose', onAdd: add });
  function remove(product: ChosenProduct): void {
    onChange((now) => now.filter(({ id }) => id !== product.id));
    offerUndo(`${product.code} removed`, () => onChange((now) => withProducts(now, [product])));
  }
  return (
    <Sheet title="Choose products" subtitle={chosen.length === 0 ? 'Nothing is chosen yet.' : `${chosen.length} chosen`} onClose={onClose} footer={<Button label="Done" onPress={onClose} />}>
      {scan.button}
      {scan.problem ? <Muted style={styles.problem}>{scan.problem}</Muted> : null}
      <ProductPicker shopId={shopId} placeholder="Find products to count…" onPick={(product) => void add(product)} />
      <View>
        {chosen.map((product, index) => (
          <Item key={product.id} first={index === 0}>
            <View style={styles.row}>
              <View style={styles.who}>
                <Words tone="strong">{product.name || product.code}</Words>
                <Words tone="muted">{product.code}</Words>
              </View>
              <Button label="Remove" variant="ghost" size="sm" fullWidth={false} accessibilityLabel={`Remove ${product.code}`} onPress={() => remove(product)} />
            </View>
          </Item>
        ))}
      </View>
      {scan.scanner}
      {scan.sheet}
    </Sheet>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  problem: { color: colors.danger },
});

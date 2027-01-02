import { StyleSheet, View } from 'react-native';
import { TextField } from '@/components/kit/Fields';
import { Statuses, Words } from '@/components/kit/Parts';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card } from '@/components/ui';
import { countSerials } from '@/lib/serials';
import type { StocktakeItem } from '@/lib/stock-count';
import { colors, spacing } from '@/theme';

/**
 * One product of a count. It is blind: nothing here says what the system holds, but for a product with serial numbers, where the
 * server tells it once the line is counted, as the missing or found ones have to be named.
 */
export function CountLineCard({ item, shopId, typed, serials, usesSerials, isSaving, problem, disabled, onType, onSave, onSerials, onSaveSerials }: {
  item: StocktakeItem;
  shopId: string;
  /** What is typed and not saved yet. */
  typed: string | undefined;
  /** The same for the serial numbers. */
  serials: string[] | undefined;
  usesSerials: boolean;
  isSaving: boolean;
  problem: string | undefined;
  disabled: boolean;
  onType: (text: string) => void;
  onSave: () => void;
  onSerials: (serials: string[]) => void;
  onSaveSerials: () => void;
}) {
  const { productCode, description, productId, counted, countedQty, expectedQty, recountRequired, isSerialised, serialNumbers } = item;
  const state = counted ? { label: `Counted ${countedQty}`, tone: 'success' as const } : { label: recountRequired ? 'Recount' : 'Not counted', tone: 'warning' as const };
  const toName = usesSerials && isSerialised && counted ? countSerials(expectedQty, countedQty) : null;
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.who}>
          <Words tone="strong">{description || productCode}</Words>
          <Words tone="muted">{productCode}</Words>
        </View>
        <Statuses statuses={[state]} />
      </View>
      <View style={styles.entry}>
        <View style={styles.quantity}>
          <TextField label="Quantity on the shelf" keyboardType="decimal-pad" value={typed ?? (counted ? String(countedQty) : '')} onChange={onType} error={problem} disabled={disabled} accessibilityLabel={`Counted quantity of ${productCode}`} />
        </View>
        <View style={styles.save}>
          <Button label="Save" size="sm" variant={typed === undefined ? 'secondary' : 'primary'} onPress={onSave} loading={isSaving} disabled={disabled || typed === undefined} accessibilityLabel={`Save the quantity of ${productCode}`} />
        </View>
      </View>
      {toName ? (
        <>
          <Words tone="muted">{toName.mode === 'out' ? `Short by ${toName.quantity}: which serials are missing?` : `Over by ${toName.quantity}: which serials were found?`}</Words>
          <SerialLineButton label={productCode} quantity={toName.quantity} mode={toName.mode} productId={productId} shopId={shopId} value={serials ?? serialNumbers} onChange={onSerials} disabled={disabled} />
          {serials === undefined ? null : <Button label="Save serials" size="sm" onPress={onSaveSerials} loading={isSaving} disabled={disabled} accessibilityLabel={`Save the serials of ${productCode}`} />}
        </>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, gap: spacing.sm, borderColor: colors.border },
  // With large text the badge goes below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  entry: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'flex-end', columnGap: spacing.md },
  quantity: { flexGrow: 1, flexShrink: 1, flexBasis: 150 },
  save: { flexGrow: 1, flexBasis: 90, marginBottom: spacing.md },
});

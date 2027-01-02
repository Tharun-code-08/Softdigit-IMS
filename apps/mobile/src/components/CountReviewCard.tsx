import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { TextField } from '@/components/kit/Fields';
import { Statuses, Words } from '@/components/kit/Parts';
import { ChoiceChips } from '@/components/ShopChips';
import { Card } from '@/components/ui';
import type { Status } from '@/lib/kit/status';
import { difference, FLAG_LABEL, reasonLabel, REASONS, type StocktakeItem, type VarianceReason } from '@/lib/stock-count';
import { colors, spacing, typography } from '@/theme';

const signed = (quantity: number) => `${quantity > 0 ? '+' : ''}${quantity}`;

/** What the approver says of a line: why it differs, or that it is to be counted again. */
type Deciding = { reason: VarianceReason | ''; onReason: (reason: VarianceReason) => void; note: string; onNote: (note: string) => void; isTicked: boolean; onTick: () => void };

/** One product of a count that is looked over: what was counted, and for who may see it what the system holds. */
export function CountReviewCard({ item, showsSystem, by, deciding, disabled }: {
  item: StocktakeItem;
  /** Not for the counter while the count is open, also where the server has told them for the serial numbers. */
  showsSystem: boolean;
  /** The name of somebody else who has counted it. */
  by?: string;
  /** Left out for everybody but the approver. */
  deciding?: Deciding;
  disabled: boolean;
}) {
  const { productCode, description, counted, countedQty, expectedQty, recountRequired, flag, approvalReason, approvalNote, notes } = item;
  const differs = showsSystem ? difference(item) : null;
  const statuses: Status[] = [
    ...(showsSystem && flag && flag !== 'NORMAL' ? [{ label: FLAG_LABEL[flag], tone: flag === 'LARGE' ? 'warning' as const : 'danger' as const }] : []),
    ...(!counted ? [{ label: recountRequired ? 'To recount' : 'Not counted', tone: 'warning' as const }] : differs === null ? [] : [differs === 0 ? { label: 'Match', tone: 'success' as const } : { label: signed(differs), tone: 'danger' as const }]),
  ];
  const figures = [showsSystem && expectedQty !== null ? `System ${expectedQty}` : null, counted ? `Counted ${countedQty}${by ? ` by ${by}` : ''}` : null].filter(Boolean).join(' · ');
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.who}>
          <Words tone="strong">{description || productCode}</Words>
          <Words tone="muted">{[productCode, figures].filter(Boolean).join(' · ')}</Words>
        </View>
        <Statuses statuses={statuses} />
      </View>
      {notes ? <Words tone="muted">{`Counter: ${notes}`}</Words> : null}
      {deciding && differs ? (
        <>
          <Words>Why does it differ?</Words>
          <ChoiceChips options={REASONS} value={deciding.reason} onChange={deciding.onReason} disabled={disabled} style={styles.chips} />
          {deciding.reason || deciding.note ? <TextField label="Note (optional)" value={deciding.note} onChange={deciding.onNote} maxLength={500} multiline disabled={disabled} accessibilityLabel={`Note on ${productCode}`} /> : null}
        </>
      ) : approvalReason && !deciding ? <Words tone="muted">{`Reason: ${reasonLabel(approvalReason)}${approvalNote ? ` · ${approvalNote}` : ''}`}</Words> : null}
      {deciding ? (
        <Pressable onPress={deciding.onTick} disabled={disabled} style={({ pressed }) => [styles.tick, pressed && styles.pressed]} accessibilityRole="checkbox" accessibilityState={{ checked: deciding.isTicked, disabled }} accessibilityLabel={`Count ${productCode} again`}>
          <Ionicons name={deciding.isTicked ? 'checkbox' : 'square-outline'} size={22} color={deciding.isTicked ? colors.primary : colors.muted} />
          <Text style={styles.tickText}>Count this line again</Text>
        </Pressable>
      ) : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, gap: spacing.sm },
  // With large text the badges go below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  chips: { marginBottom: 0 },
  tick: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48 },
  tickText: { flexShrink: 1, fontSize: typography.size.base, color: colors.text },
  pressed: { backgroundColor: colors.pressed },
});

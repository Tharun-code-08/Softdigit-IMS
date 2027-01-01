import { StyleSheet, View } from 'react-native';
import { Statuses, Words } from '@/components/kit/Parts';
import { ChoiceChips } from '@/components/ShopChips';
import { Card } from '@/components/ui';
import type { Status } from '@/lib/kit/status';
import { difference, FLAG_LABEL, reasonLabel, REASONS, type StocktakeItem, type VarianceReason } from '@/lib/stock-count';
import { spacing } from '@/theme';

const signed = (quantity: number) => `${quantity > 0 ? '+' : ''}${quantity}`;

/** One product of a count that is looked over: what was counted, and for who may see it what the system holds. */
export function CountReviewCard({ item, showsSystem, reason, onReason, disabled }: {
  item: StocktakeItem;
  /** Not for the counter while the count is open, also where the server has told them for the serial numbers. */
  showsSystem: boolean;
  /** The approver says why it differs: what is chosen so far. Left out for everybody else. */
  reason?: VarianceReason | '';
  onReason?: (reason: VarianceReason) => void;
  disabled: boolean;
}) {
  const { productCode, description, counted, countedQty, expectedQty, recountRequired, flag, approvalReason } = item;
  const differs = showsSystem ? difference(item) : null;
  const statuses: Status[] = [
    ...(showsSystem && flag && flag !== 'NORMAL' ? [{ label: FLAG_LABEL[flag], tone: flag === 'LARGE' ? 'warning' as const : 'danger' as const }] : []),
    ...(!counted ? [{ label: recountRequired ? 'To recount' : 'Not counted', tone: 'warning' as const }] : differs === null ? [] : [differs === 0 ? { label: 'Match', tone: 'success' as const } : { label: signed(differs), tone: 'danger' as const }]),
  ];
  const figures = [showsSystem && expectedQty !== null ? `System ${expectedQty}` : null, counted ? `Counted ${countedQty}` : null].filter(Boolean).join(' · ');
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.who}>
          <Words tone="strong">{description || productCode}</Words>
          <Words tone="muted">{[productCode, figures].filter(Boolean).join(' · ')}</Words>
        </View>
        <Statuses statuses={statuses} />
      </View>
      {onReason && differs ? (
        <>
          <Words>Why does it differ?</Words>
          <ChoiceChips options={REASONS} value={reason ?? ''} onChange={onReason} disabled={disabled} style={styles.chips} />
        </>
      ) : approvalReason ? <Words tone="muted">{`Reason: ${reasonLabel(approvalReason)}`}</Words> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, gap: spacing.sm },
  // With large text the badges go below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
  chips: { marginBottom: 0 },
});

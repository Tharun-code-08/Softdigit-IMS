import { memo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { TextField } from '@/components/kit/Fields';
import { Statuses, Words } from '@/components/kit/Parts';
import { SerialLineButton } from '@/components/SerialLineButton';
import { Button, Card } from '@/components/ui';
import { heldBy, type KeptNumber } from '@/lib/count-sheet';
import type { Status } from '@/lib/kit/status';
import { countSerials } from '@/lib/serials';
import type { StocktakeItem } from '@/lib/stock-count';
import { colors, spacing } from '@/theme';

export type LineActions = {
  onType: (itemId: string, text: string) => void;
  /** A field got the keyboard: whatever was typed on other lines counts by now. */
  onFocus: (itemId: string) => void;
  /** The person has left the field of the number, or of the note. */
  onLeave: (itemId: string) => void;
  onNote: (itemId: string, text: string) => void;
  onSerials: (itemId: string, serials: string[]) => void;
};

function statusesOf({ counted, countedQty, recountRequired }: StocktakeItem, number: KeptNumber | undefined, isHeldUp: boolean): Status[] {
  if (number?.state === 'again' || number?.state === 'refused' || number?.state === 'twice') return [{ label: number.state === 'again' ? 'Count again' : 'Needs you', tone: 'warning' }];
  return [
    counted ? { label: `Counted ${countedQty}`, tone: 'success' } : { label: recountRequired ? 'Recount' : 'Not counted', tone: 'warning' },
    ...(number?.state === 'waiting' ? [isHeldUp || heldBy(number) ? { label: 'Waiting to send', tone: 'warning' as const } : { label: 'Sending', tone: 'default' as const }] : []),
  ];
}

/**
 * One product of a count. What is typed counts once the person leaves the field. It is blind: nothing here says what the system holds, but for a product with serial
 * numbers, where the server tells it once it has the number, as the missing ones have to be named.
 */
export const CountedLineCard = memo(function CountedLineCard({ item, number, by, shopId, typed, note, serials, usesSerials, isHeldUp, problem, disabled, actions }: {
  /** With what this phone has counted in it. */
  item: StocktakeItem;
  /** What the server does not have yet of it. */
  number: KeptNumber | undefined;
  /** The name of somebody else who has counted it. */
  by: string | undefined;
  shopId: string;
  /** What is typed and does not count yet. */
  typed: string | undefined;
  note: string | undefined;
  /** Serial numbers that were chosen with an earlier version of the app, and not saved. */
  serials: string[] | undefined;
  usesSerials: boolean;
  /** Nothing can be sent now. */
  isHeldUp: boolean;
  problem: string | undefined;
  disabled: boolean;
  /** The same ones each time, or all lines are drawn anew at each letter. */
  actions: LineActions;
}) {
  const { id, productCode, description, uom, productId, counted, countedQty, expectedQty, isSerialised, serialNumbers, notes } = item;
  const [isNoting, setNoting] = useState(false);
  const toName = usesSerials && isSerialised && counted ? countSerials(expectedQty, countedQty) : null;
  // What was not taken stands in the field, to be put right.
  const refused = number?.state === 'refused' && number.quantity !== undefined ? String(number.quantity) : undefined;
  const isNoteOpen = isNoting || note !== undefined;
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.who}>
          <Words tone="strong">{description || productCode}</Words>
          <Words tone="muted">{[productCode, uom, by ? `counted by ${by}` : ''].filter(Boolean).join(' · ')}</Words>
        </View>
        <Statuses statuses={statusesOf(item, number, isHeldUp)} />
      </View>
      <TextField
        label="Quantity on the shelf"
        keyboardType="decimal-pad"
        value={typed ?? refused ?? (counted ? String(countedQty) : '')}
        onChange={(text) => actions.onType(id, text)}
        onFocus={() => actions.onFocus(id)}
        onBlur={() => actions.onLeave(id)}
        error={problem}
        disabled={disabled}
        accessibilityLabel={`Counted quantity of ${productCode}`}
      />
      {number?.words ? <Words>{number.words}</Words> : null}
      {toName ? (
        <>
          <Words tone="muted">{toName.mode === 'out' ? `Short by ${toName.quantity}: which serials are missing?` : `Over by ${toName.quantity}: which serials were found?`}</Words>
          <SerialLineButton label={productCode} quantity={toName.quantity} mode={toName.mode} productId={productId} shopId={shopId} value={serials ?? serialNumbers} onChange={(chosen) => actions.onSerials(id, chosen)} disabled={disabled} />
          {serials === undefined ? null : <Button label="Save serials" size="sm" onPress={() => actions.onSerials(id, serials)} disabled={disabled} accessibilityLabel={`Save the serials of ${productCode}`} />}
        </>
      ) : null}
      {isNoteOpen ? (
        <TextField
          label="Note for the approver"
          multiline
          maxLength={1000}
          value={note ?? notes ?? ''}
          onChange={(text) => actions.onNote(id, text)}
          onFocus={() => actions.onFocus(id)}
          onBlur={() => actions.onLeave(id)}
          disabled={disabled}
          accessibilityLabel={`Note on ${productCode}`}
        />
      ) : (
        <>
          {notes ? <Words tone="muted">{`Note: ${notes}`}</Words> : null}
          <Button label={notes ? 'Change the note' : 'Add a note'} variant="ghost" size="sm" fullWidth={false} onPress={() => setNoting(true)} disabled={disabled} accessibilityLabel={`${notes ? 'Change the note' : 'Add a note'} on ${productCode}`} />
        </>
      )}
    </Card>
  );
});

const styles = StyleSheet.create({
  card: { marginBottom: 0, gap: spacing.sm, borderColor: colors.border },
  // With large text the badges go below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 160 },
});

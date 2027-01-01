import { Pressable, StyleSheet, View } from 'react-native';
import { RefusalText } from '@/components/RefusalText';
import { Button, Muted } from '@/components/ui';
import type { Refusal } from '@/lib/errors';
import type { SaveMode } from '@/lib/queued-form';
import { colors, spacing } from '@/theme';

/** The foot of a form on hooks/use-queue-form: saved as a draft, or posted at once. */
export function QueueFoot({ foot, draftLabel, postLabel, reason, warning, onSave }: {
  /** `form.foot` */
  foot: { saving: SaveMode | null; isReady: boolean; refusal: Refusal | null; marked: readonly string[]; onLook?: () => void };
  draftLabel: string;
  postLabel: string;
  /** Why it cannot be saved now. What is missing in the form is marked at the tap instead. */
  reason?: string | null;
  /** What is easily overlooked, and for the server to decide. */
  warning?: string | null;
  onSave: (mode: SaveMode) => void;
}) {
  const { saving, isReady, refusal, marked, onLook } = foot;
  const isOff = !isReady || Boolean(reason) || saving !== null;
  const words = <RefusalText refusal={refusal} shown={marked} />;
  return (
    <>
      {refusal && onLook ? <Pressable onPress={onLook} accessibilityRole="button" accessibilityHint="Shows the field">{words}</Pressable> : words}
      {reason ? <Muted>{reason}</Muted> : warning ? <Muted style={styles.warning}>{warning}</Muted> : null}
      <View style={styles.buttons}>
        <View style={styles.button}><Button label={draftLabel} variant="secondary" onPress={() => onSave('draft')} loading={saving === 'draft'} disabled={isOff} /></View>
        <View style={styles.button}><Button label={postLabel} onPress={() => onSave('post')} loading={saving === 'post'} disabled={isOff} /></View>
      </View>
    </>
  );
}

const styles = StyleSheet.create({
  warning: { color: colors.warning },
  // Beside each other, so that the foot stays low on a small phone, as far as their words allow.
  buttons: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.sm },
  button: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
});

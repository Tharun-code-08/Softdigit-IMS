import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Statuses } from '@/components/kit/Parts';
import { Card, Muted } from '@/components/ui';
import type { Status } from '@/lib/kit/status';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A row of a list that is ticked at its box, and opens its page everywhere else. What can be done with the ticked ones stands below the list (`ListBar`). Without
 * `tick` it has no box, and without `onPress` it opens nothing.
 */
export function TickCard({ title, about, statuses = [], hint, tick, onPress }: {
  title: string;
  /** Below the title, a line each. */
  about: readonly string[];
  statuses?: readonly Status[];
  /** What a tap beside the box opens, for a screen reader. */
  hint: string;
  tick?: { isOn: boolean; onChange: () => void };
  onPress?: () => void;
}) {
  const words = (
    <>
      <View style={styles.head}>
        <Text style={styles.title}>{title}</Text>
        <Statuses statuses={statuses} />
      </View>
      {about.map((line) => <Muted key={line}>{line}</Muted>)}
    </>
  );
  return (
    <Card style={styles.card}>
      {tick ? (
        <Pressable onPress={tick.onChange} style={({ pressed }) => [styles.box, pressed && styles.pressed]} accessibilityRole="checkbox" accessibilityState={{ checked: tick.isOn }} accessibilityLabel={title}>
          <Ionicons name={tick.isOn ? 'checkbox' : 'square-outline'} size={24} color={tick.isOn ? colors.primary : colors.fieldBorder} />
        </Pressable>
      ) : null}
      {onPress ? (
        <Pressable onPress={onPress} style={({ pressed }) => [styles.main, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint={hint}>{words}</Pressable>
      ) : <View style={styles.main}>{words}</View>}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, marginBottom: 0 },
  box: { width: 48, minHeight: 48, alignItems: 'center', justifyContent: 'center', marginLeft: -spacing.md, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, minHeight: 48, justifyContent: 'center', gap: spacing.xs, borderRadius: radius.md },
  // With large text the status goes below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  title: { flexGrow: 1, flexShrink: 1, flexBasis: 140, fontSize: typography.size.md, fontWeight: '600', color: colors.text },
});

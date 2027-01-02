import { StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { colors, spacing, typography } from '@/theme';

/** With larger text than this an amount has no room beside its name, and would break in the middle. */
const LARGE_TEXT = 1.3;

/** One fact with its name. With large text it stands below the name. */
export function DetailField({ label, value }: { label: string; value: string | number | null | undefined }) {
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  return (
    <View style={isLarge ? styles.below : styles.row} accessible>
      <Text style={[styles.label, !isLarge && styles.half]}>{label}</Text>
      <Text style={[styles.value, !isLarge && styles.right]}>{value ?? '—'}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    paddingVertical: spacing.sm,
    borderBottomWidth: 1,
    borderBottomColor: colors.borderLight,
  },
  below: { paddingVertical: spacing.sm, borderBottomWidth: 1, borderBottomColor: colors.borderLight },
  label: {
    fontSize: typography.size.base,
    color: colors.muted,
  },
  value: {
    fontSize: typography.size.base,
    color: colors.text,
    fontWeight: typography.weight.medium,
  },
  half: { flex: 1 },
  right: { flex: 1, textAlign: 'right' },
});

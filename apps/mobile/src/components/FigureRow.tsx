import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@/theme';

/** One figure of an accounting report with its name. With large text the figure goes below the name. `isLate`: money that is overdue, or a loss. */
export function FigureRow({ label, value, isMain = false, isLate = false }: { label: string; value: string; isMain?: boolean; isLate?: boolean }) {
  return (
    <View style={styles.row} accessible accessibilityLabel={`${label}: ${value}`}>
      <Text style={[styles.label, isMain && styles.main]}>{label}</Text>
      <Text style={[styles.value, isMain && styles.main, isLate && styles.late]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', justifyContent: 'space-between', columnGap: spacing.md, minHeight: 28 },
  label: { flexShrink: 1, fontSize: typography.size.base, color: colors.textSecondary },
  value: { fontSize: typography.size.base, color: colors.text, fontVariant: ['tabular-nums'] },
  main: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  late: { color: colors.danger },
});

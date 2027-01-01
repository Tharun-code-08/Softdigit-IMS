import { StyleSheet, Text, View } from 'react-native';
import type { DayLine } from '@/lib/hr/day-line';
import { colors, spacing, typography } from '@/theme';

/** The shift as a line, with where the person checked in and where the day is now, or ended. */
export function HrDayLine({ line: { starts, ends, checkIn, end, endLabel, from, to } }: { line: DayLine }) {
  return (
    <View accessible accessibilityLabel={`Shift ${starts} to ${ends}. In ${checkIn}. ${endLabel} ${end}.`}>
      <View style={styles.row}>
        <Text style={styles.strong}>{`In ${checkIn}`}</Text>
        <Text style={styles.strong}>{`${endLabel} ${end}`}</Text>
      </View>
      <View style={styles.shift}>
        <View style={[styles.worked, { left: `${from}%`, right: `${Math.max(0, 100 - Math.max(from, to))}%` }]} />
      </View>
      <View style={styles.row}>
        <Text style={styles.muted}>{starts}</Text>
        <Text style={styles.muted}>{ends}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  // With large text the end goes below the start.
  row: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md },
  shift: { height: 8, borderRadius: 4, backgroundColor: colors.border, marginVertical: spacing.xs, overflow: 'hidden' },
  worked: { position: 'absolute', top: 0, bottom: 0, borderRadius: 4, backgroundColor: colors.primary },
  strong: { fontSize: typography.size.base, fontWeight: '600', color: colors.text },
  muted: { fontSize: typography.size.sm, color: colors.muted },
});

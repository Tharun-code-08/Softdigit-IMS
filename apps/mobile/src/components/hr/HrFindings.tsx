import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import type { PfFinding } from '@/lib/hr/due-types';
import { employeePath } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * What is wrong with the file for PF or a return. A line about a person opens their record, where the name, the days and the PF number
 * stand. `onLeave`: closes the window that this stands in. `disabled`: while something is under way there.
 */
export function HrFindings({ items, disabled = false, onLeave }: { items: readonly PfFinding[]; disabled?: boolean; onLeave?: () => void }) {
  function open(employeeId: string) {
    onLeave?.();
    openHrAddress(employeePath(employeeId));
  }
  return (
    <View>
      {items.map(({ code, employeeId, text }, index) => {
        const words = <Text style={styles.text}>{text}</Text>;
        if (!employeeId) return <View key={`${code}:${index}`} style={styles.row} accessible>{words}</View>;
        return (
          <Pressable key={`${code}:${employeeId}`} onPress={() => open(employeeId)} disabled={disabled} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ disabled }} accessibilityHint="Opens the staff record">
            {words}
            <Ionicons name="chevron-forward" size={18} color={colors.muted} />
          </Pressable>
        );
      })}
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: spacing.sm, borderRadius: radius.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { backgroundColor: colors.pressed },
  text: { flex: 1, fontSize: typography.size.base, lineHeight: 20, color: colors.text },
});

import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { hrRouteFor } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import type { OpenPoint } from '@/lib/hr/pay-types';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * What is open, each with the page where it is put right. `onHere`: leads to what stands on this page, or null when the point has no place
 * there. `onLeave`: closes the window that this stands in. `disabled`: while something is under way there.
 */
export function HrOpenPoints({ points, onHere, onLeave, disabled = false }: { points: readonly OpenPoint[]; onHere?: (point: OpenPoint) => (() => void) | null; onLeave?: () => void; disabled?: boolean }) {
  return (
    <View>
      {points.map((point, index) => {
        const { code, text, link } = point;
        const key = `${code}:${index}`;
        const open = link ? () => openHrAddress(link) : onHere?.(point);
        if (!open) return <View key={key} style={styles.row} accessible><Text style={styles.text}>{text}</Text></View>;
        const isElsewhere = link !== null && hrRouteFor(link) === null;
        return (
          <Pressable
            key={key}
            onPress={() => {
              onLeave?.();
              open();
            }}
            disabled={disabled}
            style={({ pressed }) => [styles.row, pressed && styles.pressed]}
            accessibilityRole="button"
            accessibilityState={{ disabled }}
            accessibilityHint={isElsewhere ? 'Opens on the website' : 'Opens where it is put right'}
          >
            <Text style={styles.text}>{text}</Text>
            <Ionicons name={isElsewhere ? 'open-outline' : link ? 'chevron-forward' : 'chevron-down'} size={18} color={colors.muted} />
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

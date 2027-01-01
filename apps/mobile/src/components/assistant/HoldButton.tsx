import { useRef, useState } from 'react';
import { AccessibilityInfo, ActivityIndicator, Animated, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { confirmAction } from '@/components/ConfirmSheet';
import { CARD_WORDS } from '@/lib/assistant-words';
import { haptics } from '@/lib/haptics';
import { colors, radius, spacing, typography } from '@/theme';

const HOLD_MS = 1000;

/**
 * Approve by pressing for a second, for a draft that moves stock at once. With a screen reader, where holding is
 * awkward, a tap asks first instead.
 */
export function HoldButton({ onDone, disabled, loading }: { onDone: () => void; disabled: boolean; loading: boolean }) {
  const filled = useRef(new Animated.Value(0)).current;
  const [hint, setHint] = useState(false);
  const off = disabled || loading;

  const fill = (to: number, duration: number) => Animated.timing(filled, { toValue: to, duration, useNativeDriver: true }).start();

  async function tapped() {
    if (!(await AccessibilityInfo.isScreenReaderEnabled())) {
      setHint(true);
      return;
    }
    if (await confirmAction({ title: CARD_WORDS.holdTitle, message: CARD_WORDS.holdMessage, confirmLabel: CARD_WORDS.holdAction })) onDone();
  }

  return (
    <View style={styles.wrap}>
      <Pressable
        onPressIn={() => fill(1, HOLD_MS)}
        onPressOut={() => fill(0, 150)}
        onPress={() => void tapped()}
        onLongPress={() => {
          setHint(false);
          haptics.success();
          onDone();
        }}
        delayLongPress={HOLD_MS}
        disabled={off}
        style={[styles.button, off && styles.disabled]}
        accessibilityRole="button"
        accessibilityLabel={CARD_WORDS.holdApprove}
        accessibilityState={{ disabled: off, busy: loading }}
      >
        <Animated.View style={[styles.fill, { transform: [{ scaleX: filled }] }]} />
        {loading ? <ActivityIndicator color={colors.onPrimary} /> : <Ionicons name="checkmark" size={18} color={colors.onPrimary} />}
        <Text style={styles.label}>{CARD_WORDS.holdApprove}</Text>
      </Pressable>
      {hint ? <Text style={styles.hint}>{CARD_WORDS.holdHint}</Text> : null}
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { gap: spacing.xs },
  button: { minHeight: 48, borderRadius: radius.md, backgroundColor: colors.primary, flexDirection: 'row', alignItems: 'center', justifyContent: 'center', gap: spacing.sm, overflow: 'hidden' },
  fill: { ...StyleSheet.absoluteFill, backgroundColor: colors.primaryDark, transformOrigin: 'left' },
  label: { color: colors.onPrimary, fontSize: typography.size.md, fontWeight: typography.weight.semibold },
  hint: { color: colors.muted, fontSize: typography.size.xs, textAlign: 'center' },
  disabled: { opacity: 0.5 },
});

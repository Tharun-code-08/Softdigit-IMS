import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAccessStore } from '@/store/accessStore';
import { useRoundButtonStore } from '@/store/roundButtonStore';
import { usePlan } from '@/hooks/use-plan';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { besideRound, MESSAGE_BOTTOM } from '@/lib/bottom-room';
import { isReadOnlyPlan, readOnlyWords } from '@/lib/plan-facts';
import { spacing } from '@/theme';

/** How long the banner stays after the server last refused a change because the plan ended. */
const SHOW_FOR_MS = 10 * 60_000;

/**
 * Stands while the workspace's plan says read-only (until closed), and shows after a change was
 * refused for that reason.
 */
export function ReadOnlyBanner() {
  const since = useAccessStore((s) => s.readOnlySince);
  const hidden = useAccessStore((s) => s.readOnlyHidden);
  const dismiss = useAccessStore((s) => s.hideReadOnly);
  const plan = usePlan();
  const insets = useSafeAreaInsets();
  const right = besideRound(useRoundButtonStore());
  const refused = !!since && Date.now() - since <= SHOW_FOR_MS;
  const standing = isReadOnlyPlan(plan) && !hidden;
  if (!refused && !standing) return null;
  return (
    <View style={[styles.bar, { bottom: insets.bottom + MESSAGE_BOTTOM }, right !== null && { right }]} accessibilityRole="alert">
      <Ionicons name="lock-closed-outline" size={16} color="#fff" />
      <Text style={styles.text}>{isReadOnlyPlan(plan) ? readOnlyWords(plan!.reason) : READ_ONLY_MESSAGE}</Text>
      <Pressable onPress={dismiss} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={12}>
        <Ionicons name="close" size={18} color="#fff" />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    gap: spacing.sm,
    position: 'absolute',
    left: spacing.md,
    right: spacing.md,
    paddingHorizontal: spacing.base,
    paddingVertical: spacing.sm,
    borderRadius: 10,
    backgroundColor: '#7c2d12',
    elevation: 6,
  },
  text: { flex: 1, color: '#fff', fontSize: 13, fontWeight: '600' },
});

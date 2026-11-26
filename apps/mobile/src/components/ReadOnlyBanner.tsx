import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAccessStore } from '@/store/accessStore';
import { READ_ONLY_MESSAGE } from '@/lib/auth/access-state';
import { spacing } from '@/theme';

/** How long the banner stays after the server last refused a change because the plan ended. */
const SHOW_FOR_MS = 10 * 60_000;

/** Shown after a change was refused because the workspace's plan has ended (read-only). */
export function ReadOnlyBanner() {
  const since = useAccessStore((s) => s.readOnlySince);
  const dismiss = useAccessStore((s) => s.dismissReadOnly);
  const insets = useSafeAreaInsets();
  if (!since || Date.now() - since > SHOW_FOR_MS) return null;
  return (
    <View style={[styles.bar, { bottom: insets.bottom + 72 }]} accessibilityRole="alert">
      <Ionicons name="lock-closed-outline" size={16} color="#fff" />
      <Text style={styles.text}>{READ_ONLY_MESSAGE}</Text>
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

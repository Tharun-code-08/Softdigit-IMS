import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { colors, radius, spacing, typography } from '@/theme';

/** Over data that is still on screen after a refresh failed. */
export function StaleNotice({ onRetry, message = 'Couldn’t refresh. Showing what was loaded before.' }: { onRetry: () => void; message?: string }) {
  return (
    <View style={styles.row} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <Ionicons name="cloud-offline-outline" size={18} color={colors.warning} />
      <Text style={styles.text}>{message}</Text>
      <Pressable onPress={onRetry} hitSlop={8} style={styles.retry} accessibilityRole="button" accessibilityLabel="Try again">
        <Text style={styles.retryText}>Retry</Text>
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.md, paddingVertical: spacing.sm, borderRadius: radius.md, backgroundColor: colors.warningLight, marginBottom: spacing.sm },
  text: { flex: 1, fontSize: typography.size.sm, color: colors.text },
  retry: { minHeight: 32, justifyContent: 'center' },
  retryText: { fontSize: typography.size.sm, fontWeight: '700', color: colors.primaryText },
});

import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useIsOnline } from '@/lib/network';
import { spacing, typography } from '@/theme';

/** Thin bar shown above the app while the device has no connection. */
export function OfflineBanner() {
  const online = useIsOnline();
  const insets = useSafeAreaInsets();
  if (online) return null;
  return (
    <View
      pointerEvents="none"
      style={[styles.bar, { top: insets.top + 60 }]}
      accessibilityRole="alert"
      accessibilityLabel="You are offline. Showing saved data. New receipts and issues will be sent when you reconnect."
    >
      <Ionicons name="cloud-offline-outline" size={16} color="#fff" />
      <Text style={styles.text}>Offline — showing saved data. New goods receipts and issues are queued; payments need a connection.</Text>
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
    backgroundColor: '#b45309',
    elevation: 6,
  },
  text: { flex: 1, color: '#fff', fontSize: typography.size.sm },
});

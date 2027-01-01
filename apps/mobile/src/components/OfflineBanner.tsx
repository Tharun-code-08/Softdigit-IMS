import { StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { worksOnlyForHr } from '@/lib/hr/who';
import { useIsOnline } from '@/lib/network';
import { useAuthStore } from '@/store/authStore';
import { spacing, typography } from '@/theme';

/** For somebody who works only for HR: nothing of HR is saved on the phone or sent later. */
const HR_TEXT = 'You are offline. HR needs a connection.';

/** Thin bar shown above the app while the device has no connection. */
export function OfflineBanner() {
  const online = useIsOnline();
  const insets = useSafeAreaInsets();
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  if (online) return null;
  return (
    <View
      pointerEvents="none"
      style={[styles.bar, { top: insets.top + 60 }]}
      accessibilityRole="alert"
      accessibilityLabel={hrAlone ? HR_TEXT : 'You are offline. Showing saved data. New receipts and issues will be sent when you reconnect.'}
    >
      <Ionicons name="cloud-offline-outline" size={16} color="#fff" />
      <Text style={styles.text}>{hrAlone ? HR_TEXT : 'Offline — showing saved data. New goods receipts and issues are queued; payments need a connection.'}</Text>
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

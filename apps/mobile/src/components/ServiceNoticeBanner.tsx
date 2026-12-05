import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useDismissedNotices, useServiceNotices } from '@/hooks/use-service-notices';
import { useIsOnline } from '@/lib/network';
import { noticeItems } from '@/lib/service-notices';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * An incident update or planned maintenance that SoftDigit published for this workspace (the web app shows the same).
 * One notice at a time, under the header; dismissing it shows the next. Hidden while offline: the offline bar takes
 * that place and the notice cannot be refreshed anyway.
 */
export function ServiceNoticeBanner() {
  const signedIn = useAuthStore((s) => Boolean(s.accessToken));
  const online = useIsOnline();
  const insets = useSafeAreaInsets();
  const { data } = useServiceNotices(signedIn);
  const dismissed = useDismissedNotices((s) => s.keys);
  const dismiss = useDismissedNotices((s) => s.dismiss);
  const items = noticeItems(data, dismissed);
  if (!online || items.length === 0) return null;
  const n = items[0];
  return (
    <View style={[styles.bar, n.tone === 'warn' ? styles.warn : styles.info, { top: insets.top + 60 }]} accessibilityRole="alert" accessibilityLabel={`${n.heading}. ${n.text}`}>
      <Ionicons name="warning-outline" size={16} color={colors.text} style={styles.icon} />
      <View style={styles.main}>
        <Text style={styles.heading}>{n.heading}</Text>
        <Text style={styles.text} numberOfLines={4}>
          {n.text}
        </Text>
        <Text style={styles.meta}>{items.length > 1 ? `${n.meta} · ${items.length - 1} more` : n.meta}</Text>
      </View>
      <Pressable onPress={() => dismiss(n.key)} accessibilityRole="button" accessibilityLabel="Dismiss" hitSlop={10} style={styles.close}>
        <Ionicons name="close" size={18} color={colors.text} />
      </Pressable>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: { position: 'absolute', left: spacing.md, right: spacing.md, flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, borderRadius: 10, borderWidth: 1, elevation: 6 },
  warn: { backgroundColor: colors.warningLight, borderColor: colors.warning },
  info: { backgroundColor: colors.card, borderColor: colors.border },
  icon: { marginTop: 2 },
  main: { flex: 1, gap: 2 },
  heading: { color: colors.text, fontSize: typography.size.sm, fontWeight: typography.weight.semibold },
  text: { color: colors.text, fontSize: typography.size.sm },
  meta: { color: colors.muted, fontSize: typography.size.xs },
  close: { padding: 2 },
});

import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/authStore';
import { useNotificationStore } from '@/store/notificationStore';
import { IconButton } from '@/components/ui';
import { colors, spacing, typography } from '@/theme';

/**
 * Top bar for the main (tab) screens: title on the left; screen actions, the
 * notifications bell and the profile avatar on the right. Every main screen
 * uses it, so navigation looks the same everywhere.
 */
export function AppBar({
  title,
  subtitle,
  actions,
}: {
  title: string;
  /** Second line under the title: text, or a control such as a warehouse picker. */
  subtitle?: ReactNode;
  /** Extra actions before the bell, e.g. an icon button. */
  actions?: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const unread = useNotificationStore((s) => s.unreadCount);
  const initial = (user?.name ?? '?').trim().charAt(0).toUpperCase();

  return (
    <View style={[styles.bar, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.titleWrap}>
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {typeof subtitle === 'string' ? (
          <Text style={styles.subtitle} numberOfLines={1}>
            {subtitle}
          </Text>
        ) : (
          subtitle ?? null
        )}
      </View>
      <View style={styles.actions}>
        {actions}
        <IconButton
          icon="notifications-outline"
          variant="plain"
          accessibilityLabel="Notifications"
          badge={unread > 0 ? unread : undefined}
          onPress={() => router.push('/notifications' as Href)}
        />
        <Pressable
          onPress={() => router.push('/settings' as Href)}
          hitSlop={4}
          style={({ pressed }) => [styles.avatar, pressed && styles.avatarPressed]}
          accessibilityRole="button"
          accessibilityLabel={`Account: ${user?.name ?? 'profile'}`}
        >
          <Text style={styles.avatarText}>{initial}</Text>
        </Pressable>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: 'row',
    alignItems: 'center',
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.md,
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  titleWrap: { flex: 1, marginRight: spacing.sm },
  title: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  subtitle: { fontSize: typography.size.sm, color: colors.muted, marginTop: 2 },
  actions: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  avatar: {
    width: 36,
    height: 36,
    borderRadius: 18,
    marginLeft: spacing.xs,
    backgroundColor: colors.primaryLight,
    alignItems: 'center',
    justifyContent: 'center',
  },
  avatarPressed: { opacity: 0.8 },
  avatarText: { color: colors.primaryText, fontSize: 15, fontWeight: '700' },
});

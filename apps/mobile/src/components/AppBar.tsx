import type { ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useAuthStore } from '@/store/authStore';
import { useUnreadCount } from '@/hooks/use-notifications';
import { useShops } from '@/hooks/use-shops';
import { companyName, contextLine, shopLabel } from '@/lib/context-line';
import { Ionicons } from '@expo/vector-icons';
import { IconButton } from '@/components/ui';
import { AppSwitcher } from '@/components/AppSwitcher';
import type { PhoneAppId } from '@/lib/apps/manifest';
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
  app = 'inventory',
  shopChoice,
}: {
  title: string;
  /** The app this screen belongs to: shown above the title as the app switcher (mobile 2.1). */
  app?: PhoneAppId;
  /** Second line under the title: text, or a control such as a warehouse picker. */
  subtitle?: ReactNode;
  /** Extra actions before the bell, e.g. an icon button. */
  actions?: ReactNode;
  /** A screen with its own shop choice: the picked shop ('' for all), and how to change it. */
  shopChoice?: { id: string; onPress: () => void };
}) {
  const insets = useSafeAreaInsets();
  const user = useAuthStore((s) => s.user);
  const unread = useUnreadCount().data ?? 0;
  const initial = (user?.name ?? '?').trim().charAt(0).toUpperCase();
  // HR is about the whole company, and somebody who works only for HR is not told the shops. The CRM shows every shop the
  // person works in at once.
  const showsShop = app !== 'hr' && app !== 'crm';
  const shops = useShops({ enabled: showsShop }).data ?? [];
  // Which company and shop this is, on every main screen.
  const context = contextLine(companyName(user), showsShop ? shopLabel(user, shops, shopChoice?.id) : null);

  return (
    <View style={[styles.bar, { paddingTop: insets.top + spacing.sm }]}>
      <View style={styles.titleWrap}>
        <AppSwitcher current={app} />
        <Text style={styles.title} numberOfLines={1} accessibilityRole="header">
          {title}
        </Text>
        {!context ? null : shopChoice ? (
          <Pressable onPress={shopChoice.onPress} hitSlop={8} style={styles.contextButton} accessibilityRole="button" accessibilityLabel={`${context}. Change warehouse`}>
            <Text style={[styles.context, styles.shrink]} numberOfLines={1}>
              {context}
            </Text>
            <Ionicons name="chevron-down" size={14} color={colors.muted} />
          </Pressable>
        ) : (
          <Text style={styles.context} numberOfLines={1} testID="context-line">
            {context}
          </Text>
        )}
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
          badge={unread > 0 ? Math.min(unread, 99) : undefined}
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
  context: { fontSize: typography.size.sm, color: colors.textSecondary, fontWeight: '600', marginTop: 2 },
  contextButton: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', maxWidth: '100%', minHeight: 24 },
  shrink: { flexShrink: 1 },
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

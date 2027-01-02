import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { useAuthStore } from '@/store/authStore';
import { usePageTop } from '@/hooks/use-bar-above';
import { useUnreadCount } from '@/hooks/use-notifications';
import { useShopScope } from '@/hooks/use-shop-scope';
import { companyName, contextLine, shopLabel } from '@/lib/context-line';
import { searchPage } from '@/lib/search-kinds';
import { TOP_WORDS } from '@/lib/shell-words';
import { Ionicons } from '@expo/vector-icons';
import { IconButton } from '@/components/ui';
import { AppSwitcher } from '@/components/AppSwitcher';
import { WorkingShopSheet } from '@/components/WorkingShopSheet';
import type { PhoneAppId } from '@/lib/apps/manifest';
import { colors, spacing, typography } from '@/theme';

/** With larger text than this the buttons stand below the title, or nothing would be left of it on a small phone. */
const LARGE_TEXT = 1.3;

/**
 * Top bar for the main (tab) screens: title on the left; screen actions, the search, the
 * notifications bell and the profile avatar on the right, and below them which company and shop it is. Every main screen
 * uses it, so navigation looks the same everywhere.
 */
export function AppBar({
  title,
  subtitle,
  actions,
  app = 'inventory',
  hasSearch = false,
}: {
  title: string;
  /** The app this screen belongs to: shown above the title as the app switcher (mobile 2.1). */
  app?: PhoneAppId;
  /** Second line under the title: text, or a control. */
  subtitle?: ReactNode;
  /** Extra actions before the bell, e.g. an icon button. */
  actions?: ReactNode;
  /** The screen has the way to the search itself, right below. */
  hasSearch?: boolean;
}) {
  const pageTop = usePageTop();
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  const user = useAuthStore((s) => s.user);
  const unread = useUnreadCount().data ?? 0;
  const initial = (user?.name ?? '?').trim().charAt(0).toUpperCase();
  const company = companyName(user);
  // HR is about the whole company, and somebody who works only for HR is not told the shops. The CRM shows every shop the
  // person works in at once.
  const hasOwnScope = app === 'hr' || app === 'crm';

  return (
    <View style={[styles.bar, { paddingTop: pageTop + spacing.sm }]}>
      <View style={isLarge ? styles.stacked : styles.top}>
        <View style={isLarge ? null : styles.titleWrap}>
          <AppSwitcher current={app} />
          <Text style={styles.title} numberOfLines={2} accessibilityRole="header">
            {title}
          </Text>
        </View>
        <View style={styles.actions}>
          {actions}
          {/* HR and the CRM have searches of their own, and their people are in no other one. */}
          {hasSearch || hasOwnScope ? null : <IconButton icon="search-outline" variant="plain" accessibilityLabel={TOP_WORDS.search} onPress={() => router.push(searchPage({ app }) as Href)} />}
          <IconButton
            icon="notifications-outline"
            variant="plain"
            accessibilityLabel={TOP_WORDS.notifications}
            badge={unread > 0 ? Math.min(unread, 99) : undefined}
            onPress={() => router.push('/notifications' as Href)}
          />
          <Pressable
            onPress={() => router.push('/settings' as Href)}
            hitSlop={{ top: 6, bottom: 6, left: 4, right: 6 }}
            style={({ pressed }) => [styles.avatar, pressed && styles.avatarPressed]}
            accessibilityRole="button"
            accessibilityLabel={TOP_WORDS.account(user?.name ?? TOP_WORDS.noName)}
          >
            <Text style={styles.avatarText} maxFontSizeMultiplier={typography.most.chip}>{initial}</Text>
          </Pressable>
        </View>
      </View>
      {hasOwnScope ? company && <ContextText>{company}</ContextText> : <ShopLine company={company} />}
      {typeof subtitle === 'string' ? (
        <Text style={styles.subtitle}>{subtitle}</Text>
      ) : (
        subtitle ?? null
      )}
    </View>
  );
}

const ContextText = ({ children }: { children: string }) => <Text style={styles.context} numberOfLines={2} testID="context-line">{children}</Text>;

/** Which company and shop this is, on every main screen. Whoever may work in several shops changes it here. */
function ShopLine({ company }: { company: string | null }) {
  const { shops, listShopId, canChoose } = useShopScope();
  const [isChoosing, setChoosing] = useState(false);
  const context = contextLine(company, shopLabel(shops, listShopId));
  if (!canChoose) return context ? <ContextText>{context}</ContextText> : null;
  return (
    <>
      <Pressable onPress={() => setChoosing(true)} hitSlop={8} style={({ pressed }) => [styles.contextButton, pressed && styles.avatarPressed]} accessibilityRole="button" accessibilityLabel={TOP_WORDS.changeShop(context)}>
        {/* Two lines: the shop stands last, and would be cut off first. */}
        <Text style={[styles.context, styles.shrink]} numberOfLines={2} testID="context-line">{context}</Text>
        <Ionicons name="chevron-down" size={14} color={colors.muted} />
      </Pressable>
      <WorkingShopSheet visible={isChoosing} onClose={() => setChoosing(false)} />
    </>
  );
}

const styles = StyleSheet.create({
  bar: {
    paddingHorizontal: spacing.base,
    paddingBottom: spacing.md,
    backgroundColor: colors.card,
    borderBottomWidth: StyleSheet.hairlineWidth,
    borderBottomColor: colors.border,
  },
  top: { flexDirection: 'row', alignItems: 'center' },
  stacked: { gap: spacing.xs },
  titleWrap: { flex: 1, marginRight: spacing.sm },
  title: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  subtitle: { fontSize: typography.size.sm, color: colors.muted, marginTop: 2 },
  context: { fontSize: typography.size.sm, color: colors.textSecondary, fontWeight: '600', marginTop: 2 },
  contextButton: { flexDirection: 'row', alignItems: 'center', gap: 4, alignSelf: 'flex-start', maxWidth: '100%', minHeight: 32 },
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
  avatarText: { color: colors.primaryText, fontSize: typography.size.md, fontWeight: '700' },
});

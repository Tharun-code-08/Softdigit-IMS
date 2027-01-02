import { useState, type ReactNode } from 'react';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { usePathname } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { MenuSheet } from '@/components/kit/MenuSheet';
import { IconButton, Muted } from '@/components/ui';
import { HasBarAbove } from '@/hooks/use-bar-above';
import { useIsTyping } from '@/hooks/use-is-typing';
import { useDismissedNotices, useServiceNotices } from '@/hooks/use-service-notices';
import { barAbove, type Above } from '@/lib/bar-above';
import { worksOnlyForHr } from '@/lib/hr/who';
import { useIsOnline } from '@/lib/network';
import { noticeItems, type NoticeItem } from '@/lib/service-notices';
import { useAuthStore } from '@/store/authStore';
import { colors, spacing, typography } from '@/theme';

/**
 * All pages, with the bar above them that says that the phone is offline, or what SoftDigit has published for this workspace (the website shows the same). The bar
 * pushes the pages down. What lies over them or opens as a window stays outside, so that it does not move. The pages stand in the same place whether the bar is
 * there or not: they would be built anew otherwise, without what is typed in them.
 */
export function BarAbove({ children }: { children: ReactNode }) {
  const isSignedIn = useAuthStore((s) => Boolean(s.accessToken));
  const hrAlone = useAuthStore((s) => worksOnlyForHr(s.user));
  const isOnline = useIsOnline();
  const { data } = useServiceNotices(isSignedIn && !hrAlone);
  const dismissed = useDismissedNotices((s) => s.keys);
  const above = barAbove({ isOnline, hrAlone, notices: noticeItems(data, dismissed) });
  return (
    <View style={styles.fill}>
      {above ? <Bar above={above} /> : null}
      <View style={styles.fill}>
        <HasBarAbove.Provider value={above !== null}>{children}</HasBarAbove.Provider>
      </View>
    </View>
  );
}

function Bar({ above }: { above: Above }) {
  const { top } = useSafeAreaInsets();
  // With large text and the keyboard open the field that is typed in would hardly have room: one line says enough then.
  const isTyping = useIsTyping(usePathname());
  const isPlain = above.kind === 'notice' && above.notice.tone !== 'warn';
  return (
    <View style={[styles.bar, isPlain && styles.plain, { paddingTop: top }]} accessibilityLiveRegion="polite">
      {above.kind === 'offline' ? <Offline text={above.text} isShort={isTyping} /> : <Notice key={above.notice.key} notice={above.notice} more={above.more} isShort={isTyping} />}
    </View>
  );
}

const Offline = ({ text, isShort }: { text: string; isShort: boolean }) => (
  <View style={styles.offline} accessible accessibilityRole="alert" accessibilityLabel={text}>
    <Ionicons name="cloud-offline-outline" size={18} color={colors.warning} />
    <Text style={styles.text} numberOfLines={isShort ? 1 : undefined}>{text}</Text>
  </View>
);

/** Its first lines. A tap shows all of it, and the next one comes when it is dismissed. */
function Notice({ notice: { key, heading, text, meta }, more, isShort }: { notice: NoticeItem; more: number; isShort: boolean }) {
  const dismiss = useDismissedNotices((s) => s.dismiss);
  const [isOpen, setOpen] = useState(false);
  return (
    <View style={styles.notice}>
      <Pressable onPress={() => setOpen(true)} style={({ pressed }) => [styles.main, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${heading}. ${text}`} accessibilityHint="Opens the whole notice">
        <Text style={styles.heading}>{heading}</Text>
        {isShort ? null : (
          <>
            <Text style={styles.text} numberOfLines={2}>{text}</Text>
            <Text style={styles.meta}>{more > 0 ? `${meta} · ${more} more` : meta}</Text>
          </>
        )}
      </Pressable>
      <IconButton icon="close" variant="plain" accessibilityLabel="Dismiss" onPress={() => dismiss(key)} />
      <MenuSheet visible={isOpen} title={heading} onClose={() => setOpen(false)}>
        <View style={styles.whole}>
          <Text style={styles.words}>{text}</Text>
          <Muted>{meta}</Muted>
        </View>
      </MenuSheet>
    </View>
  );
}

const styles = StyleSheet.create({
  fill: { flex: 1 },
  // A light ground, as the clock and the signs of the phone above it are dark.
  bar: { backgroundColor: colors.warningLight, borderBottomWidth: 1, borderBottomColor: colors.warning },
  plain: { backgroundColor: colors.infoLight, borderBottomColor: colors.info },
  offline: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, paddingHorizontal: spacing.base, paddingVertical: spacing.sm },
  notice: { flexDirection: 'row', alignItems: 'flex-start', paddingLeft: spacing.base, paddingRight: spacing.xs, paddingBottom: spacing.xs },
  main: { flex: 1, minHeight: 48, justifyContent: 'center', gap: 2, paddingVertical: spacing.xs },
  pressed: { opacity: 0.6 },
  heading: { fontSize: typography.size.sm, fontWeight: '600', color: colors.text },
  text: { flexShrink: 1, fontSize: typography.size.sm, lineHeight: 18, color: colors.text },
  meta: { fontSize: typography.size.xs, color: colors.textSecondary },
  whole: { gap: spacing.sm, paddingHorizontal: spacing.md, paddingBottom: spacing.md },
  words: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
});

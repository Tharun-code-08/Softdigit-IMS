import { useEffect, type ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { MarkedSpots, useFirstMark } from '@/components/kit/MarkedSpots';
import { colors, radius, spacing, typography } from '@/theme';

const SETTLE_MS = 80;
/** With larger text than this the title scrolls too, or nothing would be left for a field above the keyboard of a small phone. */
const LARGE_TEXT = 1.3;

/**
 * A window from the bottom of the screen: what it is about, the text that scrolls, and the buttons below it, above
 * the keyboard. A tap beside it does not close it, or what was typed would be lost.
 */
export function Sheet({ title, subtitle, busy = false, endIsNew = false, looks, problem, onClose, footer, children }: {
  title: string;
  subtitle?: string;
  /** Something is being sent: the back button of the phone does nothing meanwhile. */
  busy?: boolean;
  /**
   * Something came to stand at the end of the text, such as what a change would do or why it was refused: it scrolls into
   * view. Another value: something new came after that.
   */
  endIsNew?: boolean | string;
  /** From a form of this window: each time it counts up, the first field that is marked scrolls into view. */
  looks?: number;
  /** Why it was refused, above the buttons: for a window whose text goes on below the question. */
  problem?: string;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  const { scroll: body, inner, spots } = useFirstMark(looks);
  useEffect(() => {
    if (!endIsNew) return;
    // Once it is laid out.
    const timer = setTimeout(() => body.current?.scrollToEnd({ animated: true }), SETTLE_MS);
    return () => clearTimeout(timer);
  }, [endIsNew, body]);

  const heading = (
    <View>
      <Text style={styles.title} accessibilityRole="header">{title}</Text>
      {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
    </View>
  );
  return (
    <AppModal transparent animationType="slide" statusBarTranslucent onRequestClose={() => (busy ? undefined : onClose())}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.base }]} accessibilityViewIsModal>
          {isLarge ? null : heading}
          <ScrollView ref={body} innerViewRef={inner} style={[styles.body, !isLarge && styles.apart]} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {isLarge ? heading : null}
            <MarkedSpots value={spots}>{children}</MarkedSpots>
          </ScrollView>
          {problem ? <View style={styles.apart}><SheetText tone="problem">{problem}</SheetText></View> : null}
          <View style={styles.footer}>{footer}</View>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

/** What is known about a line or a request, one fact below the other. */
export function Facts({ lines, heading = false }: {
  lines: string[];
  /** The first one is the heading of the others. */
  heading?: boolean;
}) {
  return (
    <View style={styles.facts}>
      {lines.map((text, index) => (
        <Text key={index} style={[styles.fact, heading && index === 0 && styles.strong]}>{text}</Text>
      ))}
    </View>
  );
}

/** `info`: what the server has worked out, which comes while the window is open. */
export function SheetText({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'info' | 'warning' | 'problem' }) {
  const comesLater = tone === 'info' || tone === 'problem';
  return (
    <Text
      style={[styles.text, tone === 'info' && styles.info, tone === 'warning' && styles.warning, tone === 'problem' && styles.problem]}
      accessibilityRole={tone === 'problem' ? 'alert' : undefined}
      accessibilityLiveRegion={comesLater ? 'polite' : undefined}
    >
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'flex-end', backgroundColor: colors.overlay },
  sheet: {
    flexShrink: 1,
    maxHeight: '90%',
    backgroundColor: colors.card,
    borderTopLeftRadius: radius.xl,
    borderTopRightRadius: radius.xl,
    paddingHorizontal: spacing.lg,
    paddingTop: spacing.lg,
  },
  title: { fontSize: typography.size.lg, fontWeight: '700', color: colors.text },
  subtitle: { fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary, marginTop: spacing.xs },
  body: { flexGrow: 0, flexShrink: 1 },
  apart: { marginTop: spacing.md },
  content: { gap: spacing.md },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.base },
  facts: { gap: spacing.xs },
  fact: { fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary },
  strong: { fontWeight: '600', color: colors.text },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  info: { padding: spacing.md, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.infoLight },
  warning: { padding: spacing.md, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.warningLight },
  problem: { color: colors.danger },
});

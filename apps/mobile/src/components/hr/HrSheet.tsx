import type { ReactNode } from 'react';
import { KeyboardAvoidingView, ScrollView, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { AppModal } from '@/components/AppModal';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A window of HR from the bottom of the screen: what it is about, the text that scrolls, and the buttons below it, above
 * the keyboard. A tap beside it does not close it, or what was typed would be lost.
 */
export function HrSheet({ title, subtitle, busy = false, onClose, footer, children }: {
  title: string;
  subtitle?: string;
  /** Something is being sent: the back button of the phone does nothing meanwhile. */
  busy?: boolean;
  onClose: () => void;
  footer: ReactNode;
  children: ReactNode;
}) {
  const insets = useSafeAreaInsets();
  return (
    <AppModal transparent animationType="slide" statusBarTranslucent onRequestClose={() => (busy ? undefined : onClose())}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <View style={[styles.sheet, { paddingBottom: insets.bottom + spacing.base }]} accessibilityViewIsModal>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          {subtitle ? <Text style={styles.subtitle}>{subtitle}</Text> : null}
          <ScrollView style={styles.body} contentContainerStyle={styles.content} keyboardShouldPersistTaps="handled">
            {children}
          </ScrollView>
          <View style={styles.footer}>{footer}</View>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

/** What is known about a line or a request, one fact below the other. */
export function HrFacts({ lines, heading = false }: {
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

export function HrSheetText({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'warning' | 'problem' }) {
  return (
    <Text style={[styles.text, tone === 'warning' && styles.warning, tone === 'problem' && styles.problem]} accessibilityRole={tone === 'problem' ? 'alert' : undefined} accessibilityLiveRegion={tone === 'problem' ? 'polite' : undefined}>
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
  body: { flexGrow: 0, flexShrink: 1, marginTop: spacing.md },
  content: { gap: spacing.md },
  footer: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'flex-end', gap: spacing.sm, marginTop: spacing.base },
  facts: { gap: spacing.xs },
  fact: { fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary },
  strong: { fontWeight: '600', color: colors.text },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  warning: { padding: spacing.md, borderRadius: radius.md, overflow: 'hidden', backgroundColor: colors.warningLight },
  problem: { color: colors.dangerSolid },
});

import type { ReactNode } from 'react';
import { Linking, Pressable, StyleSheet, Text, View } from 'react-native';
import { Ionicons } from '@expo/vector-icons';
import { showToast } from '@/components/Toast';
import { Card, EmptyState } from '@/components/ui';
import { telLink, type Fact } from '@/lib/crm/words';
import { colors, radius, spacing, typography } from '@/theme';

/** The small pieces of the CRM pages. Windows come from HrSheet, which knows nothing of HR: it is the sheet of the app with a form in it. */
export { HrSheet as CrmSheet, HrSheetText as CrmSheetText } from '@/components/hr/HrSheet';

/** A part of a page, with what can be done in it on the right. */
export function Panel({ title, action, children }: { title?: string; action?: ReactNode; children: ReactNode }) {
  return (
    <Card style={styles.panel}>
      {title || action ? (
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">{title ?? ''}</Text>
          {action}
        </View>
      ) : null}
      {children}
    </Card>
  );
}

/** What is known, one line for each. Long values wrap below their name. */
export function Facts({ rows }: { rows: readonly Fact[] }) {
  return (
    <View>
      {rows.map(({ label, value }) => (
        <View key={label} style={styles.fact}>
          <Text style={styles.label}>{label}</Text>
          <Text style={styles.value} selectable>{value}</Text>
        </View>
      ))}
    </View>
  );
}

/** `late` stands in lists. `wrong` looks the same, and a screen reader is told when it appears. */
export const Words = ({ children, tone = 'plain' }: { children: string; tone?: 'plain' | 'muted' | 'late' | 'wrong' | 'strong' }) => (
  <Text style={[styles.words, tone === 'muted' && styles.muted, (tone === 'late' || tone === 'wrong') && styles.late, tone === 'strong' && styles.strong]} accessibilityLiveRegion={tone === 'wrong' ? 'polite' : undefined}>{children}</Text>
);

/** Something to know before going on. `children`: what can be done about it. */
export function Notice({ tone = 'warning', title, text, children }: { tone?: 'warning' | 'info'; title?: string; text?: string; children?: ReactNode }) {
  return (
    <View style={[styles.notice, tone === 'info' && styles.info]} accessibilityLiveRegion="polite">
      {title ? <Words tone="strong">{title}</Words> : null}
      {text ? <Words>{text}</Words> : null}
      {children ? <View style={styles.buttons}>{children}</View> : null}
    </View>
  );
}

export const Buttons = ({ children }: { children: ReactNode }) => <View style={styles.buttons}>{children}</View>;

/** Opens the phone's own dialler with the number in it. The person presses call there. */
export const dial = (phone: string) => void Linking.openURL(telLink(phone)).catch(() => showToast('This phone cannot make calls.', 'error'));

export function CallButton({ name, onPress }: { name: string; onPress: () => void }) {
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.call, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`Call ${name}`}>
      <Ionicons name="call" size={20} color={colors.onPrimary} />
    </Pressable>
  );
}

/** A part of the CRM that the company does not use. */
export const SwitchedOff = ({ what }: { what: string }) => <EmptyState icon="lock-closed-outline" message={`${what} are switched off in your CRM.`} />;

const styles = StyleSheet.create({
  panel: { gap: spacing.sm },
  head: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, minHeight: 32 },
  title: { flexShrink: 1, fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  fact: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', columnGap: spacing.md, paddingVertical: spacing.sm, borderBottomWidth: StyleSheet.hairlineWidth, borderBottomColor: colors.border },
  label: { fontSize: typography.size.base, color: colors.muted },
  value: { flexShrink: 1, fontSize: typography.size.base, fontWeight: '500', color: colors.text },
  words: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  muted: { color: colors.muted },
  late: { color: colors.danger, fontWeight: '600' },
  strong: { fontWeight: '600' },
  notice: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.md, backgroundColor: colors.warningLight, marginBottom: spacing.md },
  info: { backgroundColor: colors.infoLight },
  buttons: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginTop: spacing.xs },
  call: { width: 48, height: 48, borderRadius: 24, alignItems: 'center', justifyContent: 'center', backgroundColor: colors.primary },
  pressed: { opacity: 0.85 },
});

import { useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HrFold } from '@/components/hr/HrFold';
import { HrRow } from '@/components/hr/HrLinks';
import { HrText } from '@/components/hr/HrParts';
import { Button, toneColors, type Tone } from '@/components/ui';
import { openHrAddress } from '@/lib/hr/open-page';
import type { NamedRow, RunNotice } from '@/lib/hr/run-view';
import { colors, radius, spacing, typography } from '@/theme';

/** Pieces of the page of a payroll run. */

/** What came of the last step. It stays over the page while that scrolls, because the window that asked for the step is gone. */
export function HrStepNotice({ text, onClose }: { text: string; onClose: () => void }) {
  if (!text) return null;
  return (
    <View style={styles.step}>
      <Text style={styles.stepText} accessibilityRole="alert" accessibilityLiveRegion="assertive">{text}</Text>
      <Pressable onPress={onClose} hitSlop={spacing.sm} style={({ pressed }) => [styles.close, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel="Close this message">
        <Ionicons name="close" size={20} color={colors.text} />
      </Pressable>
    </View>
  );
}

const TONES: Record<RunNotice['tone'], Tone> = { info: 'info', warning: 'warning', success: 'success', plain: 'default' };
export function HrRunNotices({ notices }: { notices: readonly RunNotice[] }) {
  return notices.map(({ tone, title, message, action }) => (
    <View key={title} style={[styles.notice, { backgroundColor: toneColors[TONES[tone]].bg }]}>
      <Text style={styles.noticeTitle}>{title}</Text>
      {message ? <HrText>{message}</HrText> : null}
      {action ? <Button label={action.label} variant="secondary" size="sm" fullWidth={false} onPress={() => openHrAddress(action.to)} /> : null}
    </View>
  ));
}

/** A box to tick. `about`: what it is ticked for, where several say the same. */
export function HrTick({ label, about, isOn, disabled = false, onChange }: { label: string; about?: string; isOn: boolean; disabled?: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <Pressable
      onPress={() => onChange(!isOn)}
      disabled={disabled}
      style={({ pressed }) => [styles.tick, pressed && styles.pressed]}
      accessibilityRole="checkbox"
      accessibilityLabel={about ? `${label}: ${about}` : label}
      accessibilityState={{ checked: isOn, disabled }}
    >
      <Ionicons name={isOn ? 'checkbox' : 'square-outline'} size={24} color={isOn ? colors.primary : colors.muted} />
      <Text style={styles.tickText}>{label}</Text>
    </Pressable>
  );
}

/** The same without words, beside a row that opens something itself. `label`: for a screen reader. */
export function HrTickBox({ label, isOn, disabled = false, onChange }: { label: string; isOn: boolean; disabled?: boolean; onChange: (isOn: boolean) => void }) {
  return (
    <Pressable onPress={() => onChange(!isOn)} disabled={disabled} hitSlop={spacing.xs} style={({ pressed }) => [styles.box, pressed && styles.pressed, disabled && styles.off]} accessibilityRole="checkbox" accessibilityLabel={label} accessibilityState={{ checked: isOn, disabled }}>
      <Ionicons name={isOn ? 'checkbox' : 'square-outline'} size={24} color={isOn ? colors.primary : colors.muted} />
    </Pressable>
  );
}

/** The one thing to do on the page, below what scrolls, with what it is about or why it cannot be done yet. */
export function HrRunBar({ words, children }: { words: string; children: ReactNode }) {
  const insets = useSafeAreaInsets();
  return (
    <View style={[styles.bar, { paddingBottom: insets.bottom + spacing.md }]}>
      {words ? <Text style={styles.barWords} accessibilityLiveRegion="polite">{words}</Text> : null}
      {children}
    </View>
  );
}

/** So many names at first: a list of everybody would take its time to open. */
const AT_ONCE = 50;
/** People by name, each with why and the page where it is put right. */
export function HrNamedFold({ title, text, rows, children }: { title: string; text: string; rows: readonly NamedRow[]; children?: ReactNode }) {
  const [most, setMost] = useState(AT_ONCE);
  if (rows.length === 0) return null;
  const more = rows.length - most;
  return (
    <HrFold title={title} summary={text}>
      {children}
      {rows.slice(0, most).map((row) => <HrRow key={row.id} title={row.title} text={row.text} to={row.to} />)}
      {more > 0 ? <Button label={`Show ${Math.min(more, AT_ONCE)} more`} variant="ghost" size="sm" onPress={() => setMost((now) => now + AT_ONCE)} /> : null}
    </HrFold>
  );
}

const styles = StyleSheet.create({
  step: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm, padding: spacing.md, marginBottom: spacing.sm, borderRadius: radius.md, backgroundColor: colors.dangerLight },
  stepText: { flex: 1, fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  close: { minWidth: 32, minHeight: 32, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  notice: { gap: spacing.sm, padding: spacing.md, borderRadius: radius.md },
  noticeTitle: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.text },
  tick: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 48, paddingVertical: spacing.sm, borderRadius: radius.md },
  tickText: { flex: 1, fontSize: typography.size.md, color: colors.text },
  box: { width: 40, height: 44, alignItems: 'center', justifyContent: 'center', borderRadius: radius.md },
  off: { opacity: 0.5 },
  // To both edges of a page with the usual room around it.
  bar: { gap: spacing.sm, marginHorizontal: -spacing.base, paddingHorizontal: spacing.base, paddingTop: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border, backgroundColor: colors.card },
  barWords: { fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary },
});

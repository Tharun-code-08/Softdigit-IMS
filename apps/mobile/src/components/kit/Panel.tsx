import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@/theme';

/** Something that the person has to decide or to look at first, in the foot of a page or a window: such as a lost answer. */
export function Panel({ title, text, note, children }: { title: string; text: string; note?: string | null; children?: ReactNode }) {
  return (
    <View style={styles.panel} accessibilityRole="alert" accessibilityLiveRegion="polite">
      <View style={styles.head}>
        <Ionicons name="help-circle" size={20} color={colors.warning} />
        <Text style={styles.title}>{title}</Text>
      </View>
      <Text style={styles.text}>{text}</Text>
      {note ? <Text style={styles.note}>{note}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  panel: { gap: spacing.xs, padding: spacing.md, borderRadius: radius.lg, backgroundColor: colors.warningLight },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm },
  title: { flexShrink: 1, fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
  note: { fontSize: typography.size.sm, color: colors.textSecondary },
});

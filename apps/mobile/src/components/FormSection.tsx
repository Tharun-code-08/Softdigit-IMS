import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, spacing, typography } from '@/theme';

/**
 * A titled block of a form, like the web's FormSection ("Order Details & Delivery", "Line Items"…). Every
 * document form uses it, so the sections read the same on every screen.
 */
export function FormSection({ title, hint, children }: { title: string; hint?: string; children: ReactNode }) {
  return (
    <View style={styles.section}>
      <Text style={styles.title} accessibilityRole="header">
        {title}
      </Text>
      {hint ? <Text style={styles.hint}>{hint}</Text> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({
  section: { marginTop: spacing.lg },
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text, marginBottom: spacing.xs },
  hint: { fontSize: typography.size.sm, color: colors.muted, marginBottom: spacing.sm },
});

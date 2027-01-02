import type { ReactNode } from 'react';
import type { Ionicons } from '@expo/vector-icons';
import { ScrollView, StyleSheet, Text, View } from 'react-native';
import { AppBar } from '@/components/AppBar';
import { Card, IconCircle, Screen } from '@/components/ui';
import { usePageEnd } from '@/hooks/use-page-end';
import { colors, spacing, typography } from '@/theme';

/**
 * A whole screen in place of HR: what is missing, what to do, and the buttons. The bar on top stays, so that the other
 * apps, the notifications and the account are within reach.
 */
export function HrNotice({ icon, title, text, steps = [], error, children }: {
  icon: keyof typeof Ionicons.glyphMap;
  title: string;
  text: string;
  steps?: string[];
  error?: string | null;
  children?: ReactNode;
}) {
  const end = usePageEnd();
  return (
    <Screen style={styles.screen}>
      <AppBar title="HR" app="hr" />
      <ScrollView contentContainerStyle={[styles.body, { paddingBottom: end }]}>
        <View style={styles.head}>
          <IconCircle name={icon} size={64} />
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <Text style={styles.text}>{text}</Text>
        </View>
        {steps.length > 0 ? (
          <Card style={styles.steps}>
            {steps.map((step, index) => (
              <View key={step} style={styles.step}>
                <Text style={styles.number}>{`${index + 1}.`}</Text>
                <Text style={styles.stepText}>{step}</Text>
              </View>
            ))}
          </Card>
        ) : null}
        {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
        {children}
      </ScrollView>
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { padding: 0 },
  body: { padding: spacing.base, paddingVertical: spacing.xl, gap: spacing.sm },
  head: { alignItems: 'center', gap: spacing.sm, marginBottom: spacing.md },
  title: { color: colors.text, fontSize: typography.size.xl, fontWeight: '700', textAlign: 'center', marginTop: spacing.sm },
  text: { color: colors.textSecondary, fontSize: typography.size.md, lineHeight: 22, textAlign: 'center' },
  steps: { gap: spacing.md },
  step: { flexDirection: 'row', gap: spacing.sm },
  number: { color: colors.muted, fontSize: typography.size.md, lineHeight: 22, fontWeight: '600', minWidth: 20 },
  stepText: { flex: 1, color: colors.text, fontSize: typography.size.md, lineHeight: 22 },
  error: { color: colors.danger, fontSize: typography.size.base, textAlign: 'center' },
});

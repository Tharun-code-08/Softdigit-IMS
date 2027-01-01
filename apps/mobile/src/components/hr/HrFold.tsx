import { useState, type ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrStatuses } from '@/components/hr/HrParts';
import { Card } from '@/components/ui';
import { statusWord, type StatusName } from '@/lib/hr/status-words';
import { colors, spacing, typography } from '@/theme';

/** A card that says how much is in it, and shows it after a tap. */
export function HrFold({ title, summary, statuses = [], children }: { title: string; summary: string; statuses?: readonly StatusName[]; children: ReactNode }) {
  const [isOpen, setOpen] = useState(false);
  return (
    <Card style={styles.card}>
      <Pressable onPress={() => setOpen((now) => !now)} style={({ pressed }) => [styles.head, pressed && styles.pressed]} accessibilityRole="button" accessibilityState={{ expanded: isOpen }} accessibilityLabel={`${title}: ${[summary, ...statuses.map(statusWord)].filter(Boolean).join(', ')}`}>
        <View style={styles.main}>
          <Text style={styles.title}>{title}</Text>
          {summary ? <Text style={styles.summary}>{summary}</Text> : null}
          <HrStatuses statuses={statuses} />
        </View>
        <Ionicons name={isOpen ? 'chevron-up' : 'chevron-down'} size={18} color={colors.muted} />
      </Pressable>
      {isOpen ? <View style={styles.body}>{children}</View> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, paddingVertical: spacing.xs },
  head: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 56, paddingVertical: spacing.sm },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: 2 },
  title: { fontSize: typography.size.md, fontWeight: '700', color: colors.text },
  summary: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
  body: { gap: spacing.sm, paddingBottom: spacing.sm },
});

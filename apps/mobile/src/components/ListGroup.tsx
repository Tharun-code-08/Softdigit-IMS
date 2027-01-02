import type { ReactNode } from 'react';
import { StyleSheet, Text, View } from 'react-native';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * A titled group of list rows on one surface with hairline separators, used
 * instead of a card per item so lists stay compact.
 */
export function ListGroup({
  title,
  action,
  children,
}: {
  title?: string;
  /** Optional element at the right of the title (e.g. a "View all" ghost button). */
  action?: ReactNode;
  children: ReactNode;
}) {
  return (
    <View style={styles.wrap}>
      {title || action ? (
        <View style={styles.header}>
          {title ? (
            <Text style={styles.title} accessibilityRole="header">
              {title}
            </Text>
          ) : (
            <View />
          )}
          {action}
        </View>
      ) : null}
      <View style={styles.group}>{children}</View>
    </View>
  );
}

const styles = StyleSheet.create({
  wrap: { marginBottom: spacing.lg },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm, minHeight: 32 },
  title: { flexShrink: 1, fontSize: typography.size.lg, fontWeight: '600', color: colors.text },
  group: {
    backgroundColor: colors.card,
    borderRadius: radius.lg,
    borderWidth: StyleSheet.hairlineWidth,
    borderColor: colors.border,
    overflow: 'hidden',
  },
});

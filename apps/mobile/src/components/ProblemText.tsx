import type { ReactNode } from 'react';
import { StyleSheet, Text } from 'react-native';
import { colors, spacing, typography } from '@/theme';

/** What went wrong in a part of a page, in one sentence. A screen reader is told when it appears. Under a field the field says it, and over the button of a form `RefusalText`. */
export const ProblemText = ({ children }: { children: ReactNode }) => <Text style={styles.problem} accessibilityRole="alert" accessibilityLiveRegion="polite">{children}</Text>;

const styles = StyleSheet.create({ problem: { fontSize: typography.size.base, lineHeight: 20, color: colors.danger, marginBottom: spacing.sm } });

import type { ReactNode } from 'react';
import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrStatuses } from '@/components/hr/HrParts';
import { Card, Muted } from '@/components/ui';
import type { StatusName } from '@/lib/hr/status-words';
import { colors, radius, spacing, typography } from '@/theme';

/** A row of a list that opens its page: who or what it is, how it stands, and what there is to know before. */
export function HrOpenCard({ title, about, statuses = [], hint, onPress, children }: {
  title: string;
  /** Below the title, such as the number and the shop of a person. */
  about?: string;
  statuses?: readonly StatusName[];
  /** What a tap opens, for a screen reader. */
  hint: string;
  onPress: () => void;
  children?: ReactNode;
}) {
  return (
    <Card style={styles.card}>
      <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint={hint}>
        <View style={styles.main}>
          <View style={styles.head}>
            <View style={styles.who}>
              <Text style={styles.title}>{title}</Text>
              {about ? <Muted>{about}</Muted> : null}
            </View>
            <HrStatuses statuses={statuses} />
          </View>
          {children}
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} style={styles.chevron} />
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0 },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: spacing.xs },
  // With large text the status goes below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  title: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  chevron: { marginTop: 2 },
});

import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrStatuses } from '@/components/hr/HrParts';
import { Card, Muted } from '@/components/ui';
import { rowLines, rowMarks, type EmployeeRow } from '@/lib/hr/employee-list';
import type { StaffLogin } from '@/lib/hr/login-types';
import { colors, radius, spacing, typography } from '@/theme';

type Props = {
  row: EmployeeRow;
  /** Undefined while it is not known, and for whoever may not see it. */
  login: StaffLogin | undefined;
  onOpen: () => void;
  /** While people are chosen: a tap takes the person in or out. Null: this one cannot be chosen. */
  choice?: { chosen: boolean; onChange: (chosen: boolean) => void } | null;
};

/** One person in the list of the staff: the columns of the website, one below the other. */
export function HrEmployeeRow({ row, login, onOpen, choice }: Props) {
  const isChoosing = choice !== undefined;
  return (
    <Card style={[styles.card, choice?.chosen && styles.chosen]}>
      <Pressable
        onPress={choice ? () => choice.onChange(!choice.chosen) : onOpen}
        disabled={choice === null}
        style={({ pressed }) => [styles.row, pressed && styles.pressed, choice === null && styles.off]}
        accessibilityRole={isChoosing ? 'checkbox' : 'button'}
        accessibilityState={isChoosing ? { checked: choice?.chosen === true, disabled: choice === null } : undefined}
        accessibilityHint={isChoosing ? undefined : 'Opens the staff record'}
      >
        {choice ? <Ionicons name={choice.chosen ? 'checkbox' : 'square-outline'} size={24} color={choice.chosen ? colors.primary : colors.muted} /> : null}
        <View style={styles.words}>
          <Text style={styles.name}>{row.name}</Text>
          {rowLines(row).map((line) => <Muted key={line}>{line}</Muted>)}
          <HrStatuses statuses={rowMarks(row, login)} />
        </View>
        {isChoosing ? null : <Ionicons name="chevron-forward" size={18} color={colors.muted} />}
      </Pressable>
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, padding: 0 },
  chosen: { borderColor: colors.primary },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, minHeight: 64, padding: spacing.md, borderRadius: radius.lg },
  pressed: { backgroundColor: colors.pressed },
  off: { opacity: 0.5 },
  words: { flex: 1, gap: spacing.xs },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
});

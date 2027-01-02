import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { HrText } from '@/components/hr/HrParts';
import { PagedList } from '@/components/PagedList';
import { Card } from '@/components/ui';
import type { PagedList as PagedListState } from '@/hooks/use-paged-list';
import { stampText } from '@/lib/hr/clock';
import { actionText, changeText } from '@/lib/hr/history-text';
import type { HrHistoryKind, HrHistoryLine } from '@/lib/hr/history-types';
import { employeePath } from '@/lib/hr/hr-links';
import { openHrAddress } from '@/lib/hr/open-page';
import { colors, radius, spacing, typography } from '@/theme';

/** Changes in HR, the newest first. `showPeople`: the lines are about more than one person, and each name leads to the changes about them. */
export function HrHistoryList({ list, kind, showPeople }: { list: PagedListState<HrHistoryLine>; kind: HrHistoryKind | undefined; showPeople: boolean }) {
  const insets = useSafeAreaInsets();
  return (
    <PagedList
      list={list}
      failedMessage="Could not load the change history."
      contentContainerStyle={[styles.list, { paddingBottom: insets.bottom + spacing.xl }]}
      empty={{
        icon: 'time-outline',
        title: 'No changes found',
        message: `Changes to ${kind === 'leave' ? 'leave, leave types, opening balances and days by hand' : 'staff, logins, pay, shops, shifts, roster, holidays, attendance and settings'} are listed here as they happen.`,
      }}
      renderItem={(line) => <Line line={line} showPerson={showPeople} />}
    />
  );
}

/** One change: what happened, about whom, when and by whom, each value that is another one now, and why. */
function Line({ line: { action, employee, at, by, changes, reason }, showPerson }: { line: HrHistoryLine; showPerson: boolean }) {
  return (
    <Card style={styles.line}>
      <HrText tone="strong">{actionText(action)}</HrText>
      {showPerson && employee ? (
        <Pressable onPress={() => openHrAddress(employeePath(employee.id, 'history'))} hitSlop={spacing.xs} style={({ pressed }) => [styles.person, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Shows every change about this person">
          <Text style={styles.name}>{employee.name}</Text>
          <Ionicons name="chevron-forward" size={16} color={colors.muted} />
        </Pressable>
      ) : null}
      <HrText tone="muted">{`${stampText(at)} · ${by}`}</HrText>
      {changes.map((change, index) => <HrText key={index}>{changeText(change, action)}</HrText>)}
      {reason ? <HrText>{`Reason: ${reason}`}</HrText> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  list: { gap: spacing.sm },
  line: { gap: spacing.xs, marginBottom: 0 },
  person: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs, alignSelf: 'flex-start', minHeight: 40, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  name: { flexShrink: 1, fontSize: typography.size.base, fontWeight: '600', color: colors.primaryText },
});

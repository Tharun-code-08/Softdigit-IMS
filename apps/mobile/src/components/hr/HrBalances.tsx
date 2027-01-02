import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrItem, HrText } from '@/components/hr/HrParts';
import { HrSheetText } from '@/components/hr/HrSheet';
import { stampText } from '@/lib/hr/clock';
import { formatDate } from '@/lib/hr/dates';
import { leavePage } from '@/lib/hr/hr-pages';
import { balanceNotes, countedOf, lateOf, lateText, misplacedOf } from '@/lib/hr/leave-balance';
import { daysText, lineText, signed } from '@/lib/hr/leave-text';
import type { LeaveLine, LeaveType, PersonLeave } from '@/lib/hr/leave-types';
import { colors, radius, spacing, typography } from '@/theme';

/** What one person has left of each type. `types`: with them it also says what has to be put right by hand. */
export function HrBalances({ person, types }: { person: PersonLeave; types?: readonly LeaveType[] }) {
  const counted = countedOf(person);
  const wrong = misplacedOf(person, types);
  return (
    <>
      {counted.length === 0 ? <HrText tone="muted">This person has no days of leave here.</HrText> : null}
      {counted.map((balance, index) => (
        <HrItem key={balance.typeId} first={index === 0}>
          <View style={styles.balance}>
            <Text style={styles.name}>{balance.name}</Text>
            <Text style={styles.left}>{`${daysText(balance.left)} left`}</Text>
          </View>
          {balanceNotes(balance).map((text) => <HrText key={text} tone="muted">{text}</HrText>)}
          {lateOf(balance, person) > 0 ? <HrSheetText tone="warning">{lateText(lateOf(balance, person))}</HrSheetText> : null}
          {types ? wrong.of(balance.typeId).map((text) => <HrSheetText key={text} tone="warning">{`To put right by hand. ${text}`}</HrSheetText>) : null}
        </HrItem>
      ))}
      {types ? wrong.others.map(({ type, text }) => <HrSheetText key={`${type} ${text}`} tone="warning">{`${type}: to put right by hand. ${text}`}</HrSheetText>) : null}
    </>
  );
}

/** One line behind a balance: what it is, who entered it, and what was left after it. One of a leave opens that leave. */
export function HrBalanceLine({ line, first }: { line: LeaveLine; first: boolean }) {
  const { id, type, day, days, kind, reason, giveBy, by, at, after, requestId } = line;
  const body = (
    <View style={styles.line}>
      <View style={styles.balance}>
        <Text style={styles.name}>{`${lineText(line)}, ${type.shortName}`}</Text>
        <Text style={styles.left}>{signed(days)}</Text>
      </View>
      <HrText tone="muted">{`${formatDate(day)}, ${after} left`}</HrText>
      {/* Counted, but the server has not written it down yet. */}
      {kind === 'CARRIED_OVER' && !id ? <HrText tone="muted">Not confirmed yet</HrText> : null}
      {reason ? <HrText>{reason}</HrText> : null}
      {giveBy ? <HrText tone="muted">{`To be given by ${formatDate(giveBy)}`}</HrText> : null}
      {by && at ? <HrText tone="muted">{`${by}, ${stampText(at)}`}</HrText> : null}
    </View>
  );
  return (
    <HrItem first={first}>
      {requestId ? (
        <Pressable onPress={() => router.push(leavePage(requestId))} style={({ pressed }) => [styles.open, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the leave">
          {body}
          <Ionicons name="chevron-forward" size={18} color={colors.muted} />
        </Pressable>
      ) : body}
    </HrItem>
  );
}

const styles = StyleSheet.create({
  // With large text the number goes below the name instead of squeezing it.
  balance: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  name: { flexGrow: 1, flexShrink: 1, flexBasis: 140, fontSize: typography.size.base, lineHeight: 20, fontWeight: '600', color: colors.text },
  left: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '700', color: colors.text },
  line: { flex: 1, gap: 2 },
  open: { minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: spacing.sm, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
});

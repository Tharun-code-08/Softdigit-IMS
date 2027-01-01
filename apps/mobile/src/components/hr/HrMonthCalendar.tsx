import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { toneColors } from '@/components/ui';
import { dayKey, isEmptyDay, marksIn, marksOf, weeksOf, type ChosenDays } from '@/lib/hr/attendance-month';
import type { MonthDay, MonthRow } from '@/lib/hr/attendance-types';
import { formatDay } from '@/lib/hr/dates';
import { isWithoutResult, monthDayText } from '@/lib/hr/day-text';
import { statusTone, statusWord, type StatusName } from '@/lib/hr/status-words';
import { colors, radius, spacing, typography } from '@/theme';

type Icon = keyof typeof Ionicons.glyphMap;
/** As on the website. A status of a newer server has none of its own. */
const ICON: Partial<Record<StatusName, Icon>> = {
  present: 'checkmark', late: 'time-outline', absent: 'close', leave: 'sunny-outline', 'unpaid-leave': 'sunny', 'day-off': 'remove', holiday: 'star-outline', in: 'checkmark-circle-outline',
  'not-in': 'close-circle-outline', 'starts-later': 'ellipsis-horizontal', 'not-checked-out': 'log-out-outline', 'not-complete': 'warning-outline', 'no-shift': 'calendar-outline', 'to-be-marked': 'create-outline',
  'no-attendance': 'remove', 'still-to-come': 'remove',
};
const iconOf = (mark: StatusName): Icon => ICON[mark] ?? 'help';
const WEEK = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];

type Props = {
  row: MonthRow;
  today: string;
  /** Left out while days are opened, not chosen. */
  chosen?: ChosenDays;
  onPress: (day: MonthDay) => void;
};

/** The month of one person as a calendar, Monday first. Each day has the mark of its result, and what it means stands below. */
export function HrMonthCalendar({ row: { employeeId, name, days }, today, chosen, onPress }: Props) {
  return (
    <View style={styles.calendar}>
      <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {WEEK.map((letter, index) => <Text key={index} style={styles.letter}>{letter}</Text>)}
      </View>
      {weeksOf(days).map((week, index) => (
        <View key={index} style={styles.week}>
          {week.map((day, at) => (day
            ? <Cell key={day.date} name={name} day={day} isToday={day.date === today} isChosen={chosen?.has(dayKey({ employeeId, date: day.date }))} onPress={() => onPress(day)} />
            : <View key={`none ${at}`} style={styles.cell} />))}
        </View>
      ))}
      <Legend days={days} />
    </View>
  );
}

/** `isChosen` is undefined while days are opened, not chosen. */
function Cell({ name, day, isToday, isChosen, onPress }: { name: string; day: MonthDay; isToday: boolean; isChosen?: boolean; onPress: () => void }) {
  const isEmpty = isEmptyDay(day);
  const marks = isEmpty ? [] : marksOf(day);
  // While days are chosen: it can be opened, but there is nothing to change yet.
  const isOff = isEmpty || (isChosen !== undefined && isWithoutResult(day));
  const isOn = isChosen === true;
  const body = (
    <>
      <Text style={[styles.number, isToday && styles.today, isEmpty && styles.empty, isOn && styles.onText]}>{Number(day.date.slice(8))}</Text>
      <View style={styles.marks}>
        {marks.map((mark, index) => <Ionicons key={index} name={iconOf(mark)} size={marks.length > 1 ? 13 : 17} color={isOn ? colors.onPrimary : toneColors[statusTone(mark)].fg} />)}
      </View>
    </>
  );
  const label = `${name}, ${formatDay(day.date)}: ${monthDayText(day)}`;
  if (isOff) return <View style={styles.cell} accessible accessibilityLabel={label}>{body}</View>;
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.cell, day.waiting && styles.waiting, isOn && styles.on, pressed && !isOn && styles.pressed]}
      accessibilityRole={isChosen === undefined ? 'button' : 'checkbox'}
      accessibilityState={isChosen === undefined ? undefined : { checked: isChosen }}
      accessibilityLabel={label}
    >
      {body}
    </Pressable>
  );
}

/** What the marks of these days mean. Each day says it to a screen reader by itself. */
function Legend({ days }: { days: readonly MonthDay[] }) {
  return (
    <View style={styles.legend} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
      {marksIn(days).map((mark) => (
        <View key={mark} style={styles.meaning}>
          <Ionicons name={iconOf(mark)} size={15} color={toneColors[statusTone(mark)].fg} />
          <Text style={styles.word}>{statusWord(mark)}</Text>
        </View>
      ))}
      {days.some(({ waiting }) => waiting) ? (
        <View style={styles.meaning}>
          <View style={[styles.patch, styles.waiting]} />
          <Text style={styles.word}>{statusWord('for-hr')}</Text>
        </View>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  calendar: { gap: 2 },
  week: { flexDirection: 'row', gap: 2 },
  letter: { flex: 1, textAlign: 'center', fontSize: typography.size.xs, color: colors.muted },
  cell: { flex: 1, minHeight: 48, alignItems: 'center', justifyContent: 'center', borderRadius: radius.sm },
  pressed: { backgroundColor: colors.pressed },
  waiting: { backgroundColor: colors.warningLight },
  on: { backgroundColor: colors.primary },
  number: { fontSize: typography.size.sm, color: colors.text },
  today: { fontWeight: '700', textDecorationLine: 'underline' },
  empty: { color: colors.muted },
  onText: { color: colors.onPrimary },
  marks: { flexDirection: 'row', minHeight: 17 },
  legend: { flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: spacing.xs, marginTop: spacing.sm },
  meaning: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
  word: { fontSize: typography.size.sm, color: colors.textSecondary },
  patch: { width: 15, height: 15, borderRadius: 3 },
});

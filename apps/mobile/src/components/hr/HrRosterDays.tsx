import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { formatDay, formatDayShort } from '@/lib/hr/dates';
import { dayDetails, dayLabel, dayText } from '@/lib/hr/roster-text';
import type { RosterDay } from '@/lib/hr/roster-types';
import { colors, spacing, typography } from '@/theme';

const LOOK: Record<RosterDay['kind'], string> = { SHIFT: colors.text, HOLIDAY: colors.primaryText, OFF: colors.muted, NO_SHIFT: colors.warning, NOT_WORKING: colors.muted };

/** The days of one person, one below the other. `onPress`: left out for somebody who may not change them. */
export const HrRosterDays = ({ name, days, today, onPress }: { name: string; days: readonly RosterDay[]; today: string; onPress?: (day: RosterDay) => void }) => (
  <View>
    {days.map((day) => <Day key={day.date} name={name} day={day} isToday={day.date === today} onPress={onPress && day.kind !== 'NOT_WORKING' ? () => onPress(day) : undefined} />)}
  </View>
);

function Day({ name, day, isToday, onPress }: { name: string; day: RosterDay; isToday: boolean; onPress?: () => void }) {
  const details = dayDetails(day);
  const look = { color: day.changed ? colors.primaryText : LOOK[day.kind] };
  const body = (
    <>
      <View style={styles.main}>
        <Text style={[styles.date, isToday && styles.today]}>{`${formatDayShort(day.date)}${isToday ? ', today' : ''}`}</Text>
        <View style={styles.words}>
          <Text style={[styles.label, look]}>{dayLabel(day)}</Text>
          {details ? <Text style={styles.details}>{details.charAt(0).toUpperCase() + details.slice(1)}</Text> : null}
        </View>
      </View>
      {onPress ? <Ionicons name="create-outline" size={18} color={colors.muted} /> : null}
    </>
  );
  if (!onPress) return <View style={styles.row} accessible>{body}</View>;
  return (
    <Pressable onPress={onPress} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityLabel={`${name}, ${formatDay(day.date)}: ${dayText(day)}`} accessibilityHint="Opens the window that changes this day">
      {body}
    </Pressable>
  );
}

const styles = StyleSheet.create({
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.sm, minHeight: 48, paddingVertical: spacing.sm, borderTopWidth: StyleSheet.hairlineWidth, borderTopColor: colors.border },
  pressed: { backgroundColor: colors.pressed },
  // With large text the shift goes below the day instead of squeezing it.
  main: { flex: 1, flexDirection: 'row', flexWrap: 'wrap', columnGap: spacing.md, rowGap: 2 },
  date: { flexGrow: 1, flexBasis: 96, fontSize: typography.size.base, lineHeight: 20, color: colors.textSecondary },
  today: { fontWeight: '700', color: colors.text },
  words: { flexGrow: 2, flexShrink: 1, flexBasis: 150, gap: 2 },
  label: { fontSize: typography.size.base, lineHeight: 20, fontWeight: '600' },
  details: { fontSize: typography.size.sm, lineHeight: 18, color: colors.muted },
});

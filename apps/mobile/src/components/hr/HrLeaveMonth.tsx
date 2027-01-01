import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Muted } from '@/components/ui';
import { dayWords, weeksOf, type CalendarDay } from '@/lib/hr/leave-calendar';
import { colors, radius, spacing, typography } from '@/theme';

/** Seven columns have room for no larger text. The list below says the same in full size. */
const MOST_LARGER = 1.3;
const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];

/** A month as a page of a calendar: on each day how many are on leave, and whether somebody waits for an answer. A tap chooses a day. */
export function HrLeaveMonth({ month, days, today, chosen, onChoose }: { month: string; days: ReadonlyMap<string, CalendarDay>; today: string; chosen: string; onChoose: (day: string) => void }) {
  return (
    <View style={styles.month}>
      {/* Each day says its weekday itself. */}
      <View style={styles.week} importantForAccessibility="no-hide-descendants" accessibilityElementsHidden>
        {WEEKDAYS.map((name) => <Text key={name} style={styles.weekday} maxFontSizeMultiplier={MOST_LARGER}>{name}</Text>)}
      </View>
      {weeksOf(month).map((week, index) => (
        <View key={index} style={styles.week}>
          {week.map((date, place) => {
            const day = date ? days.get(date) : undefined;
            return date && day ? <Day key={date} date={date} day={day} isToday={date === today} isChosen={date === chosen} onPress={() => onChoose(date)} /> : <View key={place} style={styles.day} />;
          })}
        </View>
      ))}
      <View style={styles.marks}>
        <View style={styles.mark}><Text style={styles.count} maxFontSizeMultiplier={MOST_LARGER}>2</Text><Muted>People on leave</Muted></View>
        <View style={styles.mark}><Ionicons name="time-outline" size={14} color={colors.warning} /><Muted>Waits for an answer</Muted></View>
        <View style={styles.mark}><Ionicons name="star" size={12} color={colors.primary} /><Muted>Holiday</Muted></View>
      </View>
    </View>
  );
}

function Day({ date, day, isToday, isChosen, onPress }: { date: string; day: CalendarDay; isToday: boolean; isChosen: boolean; onPress: () => void }) {
  return (
    <Pressable
      onPress={onPress}
      style={({ pressed }) => [styles.day, styles.real, isToday && styles.today, isChosen && styles.chosen, pressed && !isChosen && styles.pressed]}
      accessibilityRole="button"
      accessibilityState={{ selected: isChosen }}
      accessibilityLabel={`${dayWords(date, day)}${isToday ? ', today' : ''}`}
    >
      <Text style={[styles.number, isToday && styles.strong]} maxFontSizeMultiplier={MOST_LARGER}>{Number(date.slice(8))}</Text>
      {day.onLeave > 0 ? <Text style={styles.count} maxFontSizeMultiplier={MOST_LARGER}>{day.onLeave}</Text> : null}
      <View style={styles.icons}>
        {day.waiting > 0 ? <Ionicons name="time-outline" size={14} color={colors.warning} /> : null}
        {day.holidays.length > 0 ? <Ionicons name="star" size={12} color={colors.primary} /> : null}
      </View>
    </Pressable>
  );
}

const styles = StyleSheet.create({
  month: { gap: spacing.xs },
  week: { flexDirection: 'row', gap: 2 },
  weekday: { flex: 1, textAlign: 'center', fontSize: typography.size.xs, color: colors.muted },
  day: { flex: 1, minHeight: 64 },
  real: { alignItems: 'center', gap: 2, paddingVertical: spacing.xs, borderRadius: radius.md, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  today: { borderColor: colors.primary },
  chosen: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  pressed: { backgroundColor: colors.pressed },
  number: { fontSize: typography.size.sm, color: colors.text },
  strong: { fontWeight: '700', color: colors.primaryText },
  count: { minWidth: 22, paddingHorizontal: 4, borderRadius: radius.sm, overflow: 'hidden', textAlign: 'center', fontSize: typography.size.sm, fontWeight: '700', color: colors.info, backgroundColor: colors.infoLight },
  icons: { flexDirection: 'row', alignItems: 'center', gap: 2 },
  marks: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.md, marginTop: spacing.xs },
  mark: { flexDirection: 'row', alignItems: 'center', gap: spacing.xs },
});

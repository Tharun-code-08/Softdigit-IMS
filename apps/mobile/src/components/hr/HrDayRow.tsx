import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrDayResults } from '@/components/hr/HrDayResults';
import { HrStatuses, HrText } from '@/components/hr/HrParts';
import { Card, IconButton, Muted } from '@/components/ui';
import { timesText } from '@/lib/hr/attendance-day';
import type { PlacedRow } from '@/lib/hr/attendance-types';
import { flagsOf, shiftText } from '@/lib/hr/day-text';
import { colors, radius, spacing, typography } from '@/theme';

/**
 * One person in the list of a day: the shift, when they came and went, how the day stands, and what HR has to look at. A tap
 * opens the day, or chooses the row while rows are chosen (`isChosen` is known then). `onMore`: what else there is for this person.
 */
export function HrDayRow({ row, isChosen, onPress, onMore }: { row: PlacedRow; isChosen?: boolean; onPress: () => void; onMore: () => void }) {
  const { name, designation, employeeCode, shop, day } = row;
  const isChoosing = isChosen !== undefined;
  const times = timesText(row);
  return (
    <Card style={styles.card}>
      <Pressable
        onPress={onPress}
        style={({ pressed }) => [styles.row, pressed && styles.pressed]}
        accessibilityRole={isChoosing ? 'checkbox' : 'button'}
        accessibilityState={isChoosing ? { checked: isChosen } : undefined}
        accessibilityHint={isChoosing ? undefined : 'Opens the day'}
      >
        {isChoosing ? <Ionicons name={isChosen ? 'checkbox' : 'square-outline'} size={24} color={isChosen ? colors.primary : colors.muted} /> : null}
        <View style={styles.main}>
          <Text style={styles.name}>{name}</Text>
          <Muted>{[designation ?? employeeCode, shop?.name ?? 'No shop'].join(' · ')}</Muted>
          <Muted>{shiftText(day)}</Muted>
          {times ? <HrText>{times}</HrText> : null}
          <HrDayResults day={day} />
          <HrStatuses statuses={flagsOf(row)} />
        </View>
      </Pressable>
      {/* Beside the row and not in it, or a screen reader would not find it. */}
      {isChoosing ? null : <IconButton icon="ellipsis-vertical" variant="plain" accessibilityLabel={`More for ${name}`} onPress={onMore} />}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { flexDirection: 'row', alignItems: 'center', padding: 0, marginBottom: 0 },
  row: { flex: 1, flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.lg },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: spacing.xs },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
});

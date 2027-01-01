import { Ionicons } from '@expo/vector-icons';
import { router } from 'expo-router';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { HrDayResults } from '@/components/hr/HrDayResults';
import { HrFoldedRow } from '@/components/hr/HrList';
import { HrStatuses, HrText } from '@/components/hr/HrParts';
import { Button, Card, Muted } from '@/components/ui';
import { employeePath } from '@/lib/hr/hr-links';
import { dayPage, reportPage } from '@/lib/hr/hr-pages';
import { openHrAddress } from '@/lib/hr/open-page';
import { aboutPerson, dayLines, dayMarks, daysBehind, joinerFacts, joinerText, personFacts, personText } from '@/lib/hr/report-text';
import type { DayLine, JoinerLeaverLine, PersonLine, ReportAsked } from '@/lib/hr/report-types';
import { colors, radius, spacing, typography } from '@/theme';

/** One line of each report. */

/** Everybody's days: how many of each kind, and after a tap all of them, with the way to the days behind a number. `lines`: everybody in the list. */
export const HrPersonRow = ({ line, lines, sortedBy, asked }: { line: PersonLine; lines: readonly PersonLine[]; sortedBy: string; asked: ReportAsked }) => (
  <HrFoldedRow
    title={line.name}
    text={`${aboutPerson(line)}\n${personText(line, sortedBy)}`}
    statuses={line.waiting > 0 ? ['for-hr'] : []}
    facts={personFacts(line, lines)}
    open={{ label: 'Open the employee', onPress: () => openHrAddress(employeePath(line.employeeId)) }}
  >
    {/* By the number of the person, which is theirs alone. A name may not be. */}
    {daysBehind(line).map(({ report, label, about }) => <Button key={report} label={label} variant="secondary" size="sm" fullWidth={false} accessibilityLabel={about} onPress={() => router.push(reportPage(report, { ...asked, search: line.employeeCode }))} />)}
  </HrFoldedRow>
);

/** One day on which somebody was late or absent. A tap opens the day. */
export function HrLateOrAbsentRow({ line }: { line: DayLine }) {
  const { day } = line;
  const [date, ...rest] = dayLines(line);
  return (
    <Card style={styles.card}>
      <Pressable onPress={() => router.push(dayPage({ employeeId: line.employeeId, date: day.date }))} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the day">
        <View style={styles.main}>
          <Text style={styles.name}>{line.name}</Text>
          <Muted>{aboutPerson(line)}</Muted>
          <HrText tone="strong">{date}</HrText>
          {rest.map((text) => <Muted key={text}>{text}</Muted>)}
          <HrDayResults day={day} />
          <HrStatuses statuses={dayMarks(line)} />
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>
    </Card>
  );
}

/** Somebody who joined or left, with the job of that day. */
export const HrJoinerRow = ({ line }: { line: JoinerLeaverLine }) => (
  <HrFoldedRow
    title={line.name}
    text={`${aboutPerson(line)}\n${joinerText(line)}`}
    facts={joinerFacts(line)}
    open={{ label: 'Open the job history', onPress: () => openHrAddress(employeePath(line.employeeId, 'job')) }}
  />
);

const styles = StyleSheet.create({
  card: { padding: 0, marginBottom: 0 },
  row: { flexDirection: 'row', alignItems: 'center', gap: spacing.md, padding: spacing.md, borderRadius: radius.lg },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: spacing.xs },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
});

import { ActivityIndicator, StyleSheet, Text, View } from 'react-native';
import { HrFacts } from '@/components/hr/HrSheet';
import { Badge, Button, Card, Muted } from '@/components/ui';
import type { HrApproval } from '@/lib/hr/approval-line';
import { detailsOf, kindName, lineName } from '@/lib/hr/approval-text';
import { companyToday, timeOn } from '@/lib/hr/clock';
import { formatDayShort } from '@/lib/hr/dates';
import { lineActions, spokenLabel, type LineAction } from '@/lib/hr/line-actions';
import { colors, spacing, typography } from '@/theme';

/** One line of what waits for HR: who, what, since when, and the buttons that it can have. */
export function HrApprovalCard({ line, readOnly, busy, onAction }: {
  line: HrApproval;
  /** The plan has ended. */
  readOnly: boolean;
  /** An answer to it is under way. */
  busy: boolean;
  onAction: (action: LineAction) => void;
}) {
  const { note, actions } = lineActions(line, { readOnly });
  return (
    <Card style={styles.card}>
      <View style={styles.head}>
        <View style={styles.who}>
          <Text style={styles.name}>{line.name}</Text>
          <Muted>{[line.employeeCode, line.shop?.name ?? 'No shop'].filter(Boolean).join(' · ')}</Muted>
        </View>
        <View style={styles.what}>
          <Badge label={kindName(line.kind)} tone="primary" />
          {line.date ? <Muted>{formatDayShort(line.date)}</Muted> : null}
        </View>
      </View>
      <HrFacts lines={detailsOf(line)} />
      <Muted>{`Waiting since ${timeOn(companyToday(), line.since)}`}</Muted>
      {note ? <Muted>{note}</Muted> : null}
      {actions.length > 0 ? (
        <View style={styles.answer}>
          {/* They keep their room while an answer is under way, so that the lines below do not move. */}
          <View style={[styles.actions, busy && styles.hidden]} pointerEvents={busy ? 'none' : 'auto'} importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}>
            {actions.map((action, index) => (
              <View key={action.label} style={styles.action}>
                <Button
                  label={action.label}
                  size="sm"
                  disabled={busy}
                  variant={index === actions.length - 1 && action.do !== 'WEBSITE' && !isNo(action) ? 'primary' : 'secondary'}
                  accessibilityLabel={spokenLabel(line, action)}
                  onPress={() => onAction(action)}
                />
              </View>
            ))}
          </View>
          {busy ? (
            <View style={styles.busy} accessible accessibilityLabel={`Sending your answer: ${lineName(line)}`} accessibilityState={{ busy: true }}>
              <ActivityIndicator color={colors.primary} />
            </View>
          ) : null}
        </View>
      ) : null}
    </Card>
  );
}

const isNo = (action: LineAction) => action.do === 'ANSWER' && !action.yes;

const styles = StyleSheet.create({
  card: { gap: spacing.sm, marginBottom: 0 },
  // With large text the kind goes below the name instead of squeezing it.
  head: { flexDirection: 'row', flexWrap: 'wrap', justifyContent: 'space-between', gap: spacing.sm },
  who: { flexGrow: 1, flexShrink: 1, flexBasis: 120 },
  name: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  what: { alignItems: 'flex-end', gap: spacing.xs },
  answer: { marginTop: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: { flexGrow: 1, minWidth: 130 },
  hidden: { opacity: 0 },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});

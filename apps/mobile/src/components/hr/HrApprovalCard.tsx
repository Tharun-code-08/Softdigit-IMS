import { ActivityIndicator, StyleSheet, View } from 'react-native';
import { HrLineHead, type HrChoice } from '@/components/hr/HrLineHead';
import { Button, Card, Muted } from '@/components/ui';
import type { HrApproval } from '@/lib/hr/approval-line';
import { detailsOf, lineName } from '@/lib/hr/approval-text';
import { companyToday, timeOn } from '@/lib/hr/clock';
import { linePage } from '@/lib/hr/hr-pages';
import { isMainAction, lineActions, spokenLabel, type LineAction } from '@/lib/hr/line-actions';
import { colors, spacing } from '@/theme';

/** One line of what waits: who, what, since when, and the buttons that it can have. */
export function HrApprovalCard({ line, readOnly, busy, choice, onOpen, onAction }: {
  line: HrApproval;
  /** The plan has ended. */
  readOnly: boolean;
  /** An answer to it is under way. */
  busy: boolean;
  /** Null for a line that is decided by itself. */
  choice: HrChoice | null;
  onOpen: () => void;
  onAction: (action: LineAction) => void;
}) {
  const { note, actions } = lineActions(line, { readOnly });
  const page = linePage(line);
  const since = timeOn(companyToday(), line.since);
  const isWithManager = line.waitingFor?.as === 'MANAGER';
  return (
    <Card style={styles.card}>
      <HrLineHead line={line} details={detailsOf(line)} choice={choice} open={page && { label: `${page.label}: ${lineName(line)}`, onPress: onOpen }} />
      <Muted>{isWithManager ? `Waits for ${line.waitingFor?.name ?? 'a former user'}, since ${since}` : `Waiting since ${since}`}</Muted>
      {note ? <Muted>{note}</Muted> : null}
      {actions.length > 0 ? (
        <View style={styles.answer}>
          {/* They keep their room while an answer is under way, so that the lines below do not move. */}
          <View style={[styles.actions, busy && styles.hidden]} pointerEvents={busy ? 'none' : 'auto'} importantForAccessibility={busy ? 'no-hide-descendants' : 'auto'}>
            {actions.map((action) => (
              <View key={action.label} style={styles.action}>
                <Button label={action.label} size="sm" disabled={busy} variant={isMainAction(action) ? 'primary' : 'secondary'} accessibilityLabel={spokenLabel(line, action)} onPress={() => onAction(action)} />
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

const styles = StyleSheet.create({
  card: { gap: spacing.sm, marginBottom: 0 },
  answer: { marginTop: spacing.xs },
  actions: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  action: { flexGrow: 1, minWidth: 130 },
  hidden: { opacity: 0 },
  busy: { ...StyleSheet.absoluteFill, alignItems: 'center', justifyContent: 'center' },
});

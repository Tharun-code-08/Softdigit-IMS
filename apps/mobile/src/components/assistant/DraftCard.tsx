import { StyleSheet, Text, View } from 'react-native';
import { ReplyText } from './ReplyText';
import { Button, Card } from '@/components/ui';
import { draftGate, type AssistantDraft } from '@/lib/assistant';
import { colors, spacing, typography } from '@/theme';

/** A draft with what may be done with it here. Approving a payment asks the phone to confirm it's you first. */
export function DraftCard({
  draft,
  busy,
  disabled,
  onApprove,
  onCancel,
}: {
  draft: AssistantDraft;
  busy: 'approve' | 'cancel' | null;
  disabled: boolean;
  onApprove: () => void;
  onCancel: () => void;
}) {
  const gate = draftGate(draft);
  const off = disabled || busy !== null;
  return (
    <Card style={styles.draft}>
      <Text style={styles.label} accessibilityRole="header">
        {`Draft #${draft.taskNumber} · ${draft.status === 'FAILED' ? 'stopped part way' : 'waiting for you'}`}
      </Text>
      <ReplyText text={draft.summary} />
      {gate.approve || gate.cancel ? (
        <View style={styles.buttons}>
          {gate.approve ? (
            <View style={styles.flex}>
              <Button label="Approve" icon={draft.stepUp ? 'finger-print-outline' : 'checkmark'} onPress={onApprove} loading={busy === 'approve'} disabled={off} />
            </View>
          ) : null}
          {gate.cancel ? (
            <View style={styles.flex}>
              <Button label="Cancel" accessibilityLabel="Cancel this draft" variant="secondary" onPress={onCancel} loading={busy === 'cancel'} disabled={off} />
            </View>
          ) : null}
        </View>
      ) : null}
      <Text style={styles.note}>{gate.note}</Text>
    </Card>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  draft: { borderColor: colors.primary, backgroundColor: colors.primaryLight, gap: spacing.sm, marginTop: spacing.sm, marginBottom: 0 },
  label: { color: colors.primaryText, fontSize: typography.size.xs, fontWeight: typography.weight.semibold, textTransform: 'uppercase', letterSpacing: 0.5 },
  buttons: { flexDirection: 'row', gap: spacing.sm },
  note: { color: colors.muted, fontSize: typography.size.xs },
});

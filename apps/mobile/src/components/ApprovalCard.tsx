import { Ionicons } from '@expo/vector-icons';
import { Pressable, StyleSheet, Text, View } from 'react-native';
import { Buttons, Statuses } from '@/components/kit/Parts';
import { Button, Card, Muted } from '@/components/ui';
import { approvalLabel, approvalStatuses, approvalTitle, canApproveFromList, pendingFor, type ApprovalBox, type ApprovalRequest, type Decision } from '@/lib/approval-rules';
import { formatCurrency } from '@/lib/format';
import { colors, radius, spacing, typography } from '@/theme';

/** One request in a list: what it is about, who asked, and the decision where it is this person's. */
export function ApprovalCard({ approval, box, decision, isApproving, isHeld, onOpen, onApprove, onReject }: {
  approval: ApprovalRequest;
  box: ApprovalBox;
  decision: Decision;
  /** Its approval is on its way. */
  isApproving: boolean;
  /** It cannot be decided now (`isHeld` of hooks/use-decisions). */
  isHeld: boolean;
  onOpen: () => void;
  onApprove: () => void;
  onReject: () => void;
}) {
  const { approvalType, amount, requester, approver, createdAt, description } = approval;
  const title = approvalTitle(approval);
  const kind = approvalLabel(approvalType);
  const who = box === 'sent' ? (approver?.name ? `Asked of ${approver.name}` : null) : requester?.name ? `Asked by ${requester.name}` : null;
  const waits = decision.kind === 'decided' ? null : `Waiting for ${pendingFor(createdAt)}`;
  const about = [title === kind ? null : kind, amount == null ? null : formatCurrency(amount), who, waits].filter(Boolean).join(' · ');
  // What is not for this person to decide says so.
  const note = decision.kind === 'decide' || decision.kind === 'decided' ? null : decision.note;

  return (
    <Card style={styles.card}>
      <Pressable onPress={onOpen} style={({ pressed }) => [styles.row, pressed && styles.pressed]} accessibilityRole="button" accessibilityHint="Opens the approval">
        <View style={styles.main}>
          <Text style={styles.title}>{title}</Text>
          <Muted>{about}</Muted>
          {description ? <Text style={styles.text} numberOfLines={3}>{description}</Text> : null}
          <Statuses statuses={approvalStatuses(approval)} />
        </View>
        <Ionicons name="chevron-forward" size={18} color={colors.muted} />
      </Pressable>
      {decision.kind === 'decide' ? (
        <Buttons>
          {canApproveFromList(approvalType) ? (
            <Button label="Approve" size="sm" fullWidth={false} accessibilityLabel={`Approve ${title}`} loading={isApproving} disabled={isHeld} onPress={onApprove} />
          ) : (
            <Button label="Review" size="sm" fullWidth={false} accessibilityLabel={`Review ${title}`} onPress={onOpen} />
          )}
          <Button label="Reject" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Reject ${title}`} disabled={isHeld} onPress={onReject} />
        </Buttons>
      ) : note && box === 'waiting' ? <Muted>{note}</Muted> : null}
    </Card>
  );
}

const styles = StyleSheet.create({
  card: { marginBottom: 0, gap: spacing.md },
  row: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.xs, borderRadius: radius.md },
  pressed: { backgroundColor: colors.pressed },
  main: { flex: 1, gap: spacing.xs },
  title: { fontSize: typography.size.md, fontWeight: '600', color: colors.text },
  text: { fontSize: typography.size.base, lineHeight: 20, color: colors.text },
});

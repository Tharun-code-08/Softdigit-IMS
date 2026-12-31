import { useEffect, useState } from 'react';
import { KeyboardAvoidingView, StyleSheet, Text, View } from 'react-native';
import { AppModal } from '@/components/AppModal';
import { Button, Input, Subtitle } from '@/components/ui';
import { showToast } from '@/components/Toast';
import { useRejectApproval } from '@/hooks/use-approvals';
import { approvalTitle, rejectionReasonProblem, type ApprovalRequest } from '@/lib/approval-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing } from '@/theme';

/** Reject with a reason the requester can act on (list and detail page share it). */
export function RejectApprovalSheet({ approval, onClose, onRejected }: { approval: ApprovalRequest | null; onClose: () => void; onRejected?: () => void }) {
  const reject = useRejectApproval();
  const [reason, setReason] = useState('');
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    setReason('');
    setError(null);
  }, [approval?.id]);

  async function confirm() {
    if (!approval) return;
    const problem = rejectionReasonProblem(reason);
    if (problem) return setError(problem);
    try {
      await reject.mutateAsync({ id: approval.id, rejectionReason: reason.trim() });
      showToast('Rejected');
      onClose();
      onRejected?.();
    } catch (err) {
      setError(getApiErrorMessage(err, 'Could not reject this request.'));
    }
  }

  return (
    <AppModal visible={approval !== null} transparent animationType="fade" onRequestClose={onClose}>
      <KeyboardAvoidingView behavior="padding" style={styles.backdrop}>
        <View style={styles.card}>
          <Subtitle>Reject {approval ? approvalTitle(approval) : ''}</Subtitle>
          <Input placeholder="Reason for rejection" value={reason} onChangeText={(v) => { setReason(v); if (error) setError(null); }} autoFocus multiline accessibilityLabel="Reason for rejection" />
          {error ? <Text style={styles.error} accessibilityRole="alert">{error}</Text> : null}
          <View style={styles.actions}>
            <Button label="Cancel" variant="secondary" size="sm" onPress={onClose} />
            <Button label="Reject" variant="danger" size="sm" loading={reject.isPending} onPress={() => void confirm()} />
          </View>
        </View>
      </KeyboardAvoidingView>
    </AppModal>
  );
}

const styles = StyleSheet.create({
  backdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  card: { backgroundColor: colors.card, borderRadius: 12, padding: spacing.lg, gap: spacing.md },
  actions: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end' },
  error: { color: colors.dangerSolid, fontSize: 14 },
});

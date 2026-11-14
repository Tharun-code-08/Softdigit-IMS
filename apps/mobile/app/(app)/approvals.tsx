import { useState } from 'react';
import {
  Alert,
  FlatList,
  KeyboardAvoidingView,
  Modal,
  Platform,
  RefreshControl,
  StyleSheet,
  View,
} from 'react-native';
import { router, type Href } from 'expo-router';
import { Screen, Card, Muted, Subtitle, Badge, Button, EmptyState, Input } from '@/components/ui';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import {
  useApproveApproval,
  usePendingApprovals,
  useRejectApproval,
  type ApprovalRequest,
  type ApprovalType,
} from '@/hooks/use-approvals';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing, typography } from '@/theme';
import { formatCurrency } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';

const TYPE_LABELS: Record<ApprovalType, string> = {
  GOODS_RECEIPT: 'Goods receipt',
  PURCHASE_ORDER: 'Purchase order',
  RFQ: 'RFQ',
  SALES_QUOTATION: 'Sales quotation',
  WAREHOUSE_TRANSFER: 'Transfer',
  INVENTORY_ADJUSTMENT: 'Stock adjustment',
};

/** Only document types that have a mobile detail screen get a Details button. */
function detailRoute(approval: ApprovalRequest): Href | null {
  if (approval.approvalType === 'GOODS_RECEIPT') return `/goods-receipts/${approval.referenceId}`;
  if (approval.approvalType === 'PURCHASE_ORDER') return `/purchase-orders/${approval.referenceId}`;
  return null;
}

function isOverdue(approval: ApprovalRequest): boolean {
  return !!approval.requiredAt && new Date(approval.requiredAt).getTime() < Date.now();
}

export default function ApprovalsScreen() {
  const query = usePendingApprovals();
  const approve = useApproveApproval();
  const reject = useRejectApproval();
  const [rejecting, setRejecting] = useState<ApprovalRequest | null>(null);
  const [reason, setReason] = useState('');

  const approvals = query.data ?? [];
  const overdueCount = approvals.filter(isOverdue).length;
  const busyId = approve.isPending
    ? approve.variables
    : reject.isPending
      ? reject.variables?.id
      : undefined;

  function nameOf(approval: ApprovalRequest) {
    return approval.documentNumber ?? TYPE_LABELS[approval.approvalType] ?? 'request';
  }

  function onApprove(approval: ApprovalRequest) {
    confirmAlert('Approve', `Approve ${nameOf(approval)}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Approve',
        onPress: async () => {
          try {
            await approve.mutateAsync(approval.id);
            showToast('Approved');
          } catch (err) {
            Alert.alert('Not approved', getApiErrorMessage(err, 'Could not approve this request.'));
          }
        },
      },
    ]);
  }

  function openReject(approval: ApprovalRequest) {
    setReason('');
    setRejecting(approval);
  }

  async function confirmReject() {
    if (!rejecting) return;
    const rejectionReason = reason.trim();
    if (!rejectionReason) {
      Alert.alert('Reason required', 'Say why this request is being rejected.');
      return;
    }
    try {
      await reject.mutateAsync({ id: rejecting.id, rejectionReason });
      showToast('Rejected');
      setRejecting(null);
    } catch (err) {
      Alert.alert('Not rejected', getApiErrorMessage(err, 'Could not reject this request.'));
    }
  }

  return (
    <Screen style={styles.screen}>
      <View style={styles.header}>
        {approvals.length > 0 && <Badge label={String(approvals.length)} tone="danger" />}
      </View>

      <View style={styles.stats}>
        <StatCard label="Pending" value={approvals.length} tone="warning" />
        <StatCard label="Overdue" value={overdueCount} tone="danger" />
      </View>

      <FlatList
        data={approvals}
        keyExtractor={(item) => item.id}
        refreshControl={
          <RefreshControl refreshing={query.isRefetching} onRefresh={() => query.refetch()} />
        }
        ListEmptyComponent={
          query.isLoading ? (
            <ListSkeleton />
          ) : query.isError ? (
            <ErrorState message="Could not load approvals." onRetry={() => query.refetch()} />
          ) : (
            <EmptyState message="No pending approvals" icon="checkmark-circle-outline" />
          )
        }
        renderItem={({ item }) => {
          const route = detailRoute(item);
          const overdue = isOverdue(item);
          return (
            <Card style={overdue ? styles.overdueCard : undefined}>
              <View style={styles.approvalHeader}>
                <View style={styles.approvalInfo}>
                  <Badge
                    label={TYPE_LABELS[item.approvalType] ?? item.approvalType}
                    tone={overdue ? 'danger' : 'primary'}
                  />
                  <View style={styles.numberAndDesc}>
                    {item.documentNumber ? <Muted style={styles.number}>{item.documentNumber}</Muted> : null}
                    {item.description ? <Muted style={styles.desc}>{item.description}</Muted> : null}
                  </View>
                </View>
              </View>

              <View style={styles.approvalDetails}>
                {item.amount != null ? (
                  <DetailRow label="Amount" value={formatCurrency(Number(item.amount))} />
                ) : null}
                <DetailRow
                  label="Pending for"
                  value={formatPendingTime(Date.now() - new Date(item.createdAt).getTime())}
                />
              </View>

              {overdue ? <Muted style={styles.overdueLabel}>⚠ Past its required-by time</Muted> : null}

              <View style={styles.actions}>
                {route ? (
                  <Button label="Details" variant="secondary" size="sm" onPress={() => router.push(route)} />
                ) : null}
                <Button label="Reject" variant="secondary" size="sm" onPress={() => openReject(item)} />
                <Button
                  label="Approve"
                  size="sm"
                  loading={busyId === item.id}
                  onPress={() => onApprove(item)}
                />
              </View>
            </Card>
          );
        }}
      />

      <Modal
        visible={rejecting !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setRejecting(null)}
      >
        <KeyboardAvoidingView
          behavior={Platform.OS === 'ios' ? 'padding' : undefined}
          style={styles.modalBackdrop}
        >
          <View style={styles.modalCard}>
            <Subtitle>Reject {rejecting ? nameOf(rejecting) : ''}</Subtitle>
            <Input
              placeholder="Reason for rejection"
              value={reason}
              onChangeText={setReason}
              autoFocus
              multiline
            />
            <View style={styles.actions}>
              <Button label="Cancel" variant="secondary" size="sm" onPress={() => setRejecting(null)} />
              <Button
                label="Reject"
                variant="danger"
                size="sm"
                loading={reject.isPending}
                onPress={confirmReject}
              />
            </View>
          </View>
        </KeyboardAvoidingView>
      </Modal>
    </Screen>
  );
}

function StatCard({
  label,
  value,
  tone,
}: {
  label: string;
  value: number;
  tone: 'warning' | 'danger';
}) {
  const bgColor = tone === 'danger' ? colors.danger : colors.warning;
  return (
    <View style={[styles.statCard, { backgroundColor: bgColor + '12' }]}>
      <Muted style={styles.statLabel}>{label}</Muted>
      <Muted style={[styles.statValue, { color: bgColor }]}>{value}</Muted>
    </View>
  );
}

function DetailRow({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.detailRow}>
      <Muted style={styles.detailLabel}>{label}</Muted>
      <Muted style={styles.detailValue}>{value}</Muted>
    </View>
  );
}

function formatPendingTime(ms: number): string {
  const hours = Math.floor(ms / (1000 * 60 * 60));
  const days = Math.floor(hours / 24);

  if (days > 0) {
    return `${days} day${days > 1 ? 's' : ''}`;
  }
  if (hours > 0) {
    return `${hours}h`;
  }
  return 'Just now';
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
    marginBottom: spacing.lg,
  },
  stats: {
    flexDirection: 'row',
    gap: spacing.md,
    marginBottom: spacing.lg,
  },
  statCard: {
    flex: 1,
    padding: spacing.md,
    borderRadius: 8,
    alignItems: 'center',
  },
  statLabel: {
    fontSize: typography.size.xs,
    textTransform: 'uppercase',
    marginBottom: spacing.xs,
  },
  statValue: {
    fontSize: typography.size.lg,
    fontWeight: '700' as const,
  },
  approvalHeader: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'flex-start',
    marginBottom: spacing.md,
  },
  approvalInfo: {
    flex: 1,
    gap: spacing.sm,
  },
  numberAndDesc: {
    gap: spacing.xs,
  },
  number: {
    fontWeight: '600' as const,
    fontSize: typography.size.base,
  },
  desc: {
    fontSize: typography.size.sm,
  },
  approvalDetails: {
    gap: spacing.md,
    marginBottom: spacing.md,
    paddingBottom: spacing.md,
    borderBottomColor: colors.border,
    borderBottomWidth: 1,
  },
  detailRow: {
    flexDirection: 'row',
    justifyContent: 'space-between',
    alignItems: 'center',
  },
  detailLabel: {
    fontSize: typography.size.sm,
  },
  detailValue: {
    fontWeight: '600' as const,
  },
  overdueLabel: {
    color: colors.danger,
    marginBottom: spacing.md,
    fontSize: typography.size.sm,
  },
  overdueCard: {
    borderColor: colors.danger,
    borderWidth: 1,
  },
  actions: {
    flexDirection: 'row',
    gap: spacing.sm,
  },
  modalBackdrop: {
    flex: 1,
    justifyContent: 'center',
    padding: spacing.lg,
    backgroundColor: colors.overlay,
  },
  modalCard: {
    backgroundColor: colors.card,
    borderRadius: 12,
    padding: spacing.lg,
    gap: spacing.md,
  },
});

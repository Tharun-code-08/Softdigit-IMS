import { useState } from 'react';
import { Alert, FlatList, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Badge, Button, Card, EmptyState, Muted, Screen } from '@/components/ui';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { RejectApprovalSheet } from '@/components/RejectApprovalSheet';
import { useApproveApproval, usePendingApprovals, type ApprovalRequest } from '@/hooks/use-approvals';
import { approvalLabel, approvalTitle, canApproveFromList, isMoneyApproval, isOverdue, pendingFor } from '@/lib/approval-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing, typography } from '@/theme';
import { formatCurrency } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';

/**
 * Approvals waiting on you (mobile roadmap P14): every type the server has. Tap one for its page
 * (who asked, comments, the document). Journal and payment entries are approved only there.
 */
export default function ApprovalsScreen() {
  const query = usePendingApprovals();
  const approve = useApproveApproval();
  const [rejecting, setRejecting] = useState<ApprovalRequest | null>(null);

  // With money approvals switched off for phones, journal and payment entries are not listed here.
  const moneyOff = usePhoneSwitchedOff('money-approvals');
  const all = query.data ?? [];
  const approvals = moneyOff ? all.filter((a) => !isMoneyApproval(a.approvalType)) : all;
  const hidden = all.length - approvals.length;
  const overdueCount = approvals.filter((a) => isOverdue(a)).length;
  const open = (a: ApprovalRequest) => router.push(`/approvals/${a.id}` as Href);

  function onApprove(approval: ApprovalRequest) {
    confirmAlert('Approve', `Approve ${approvalTitle(approval)}?`, [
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

  return (
    <Screen style={styles.screen}>
      <View style={styles.stats}>
        <StatCard label="Pending" value={approvals.length} tone="warning" />
        <StatCard label="Overdue" value={overdueCount} tone="danger" />
      </View>
      {hidden > 0 ? <Muted style={styles.hidden}>Money approvals are not available on the phone right now.</Muted> : null}

      <FlatList
        data={approvals}
        keyExtractor={(item) => item.id}
        contentContainerStyle={styles.list}
        refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
        ListEmptyComponent={
          query.isLoading ? (
            <ListSkeleton />
          ) : query.isError ? (
            <ErrorState message="Could not load approvals." onRetry={() => query.refetch()} />
          ) : (
            <EmptyState message={hidden > 0 ? 'Nothing else to approve' : 'No pending approvals'} icon="checkmark-circle-outline" />
          )
        }
        renderItem={({ item }) => {
          const overdue = isOverdue(item);
          const money = isMoneyApproval(item.approvalType);
          return (
            <Pressable onPress={() => open(item)} accessibilityRole="button" accessibilityLabel={`${approvalLabel(item.approvalType)} ${approvalTitle(item)}`}>
              <Card style={overdue ? styles.overdueCard : undefined}>
                <View style={styles.badges}>
                  <Badge label={approvalLabel(item.approvalType)} tone={overdue ? 'danger' : 'primary'} />
                  {money ? <Badge label="Money" tone="warning" /> : null}
                </View>
                <View style={styles.numberAndDesc}>
                  {item.documentNumber ? <Muted style={styles.number}>{item.documentNumber}</Muted> : null}
                  {item.description ? <Text style={styles.desc} numberOfLines={2}>{item.description}</Text> : null}
                </View>

                <View style={styles.details}>
                  {item.amount != null ? <DetailRow label="Amount" value={formatCurrency(Number(item.amount))} /> : null}
                  {item.requester?.name ? <DetailRow label="Asked by" value={item.requester.name} /> : null}
                  <DetailRow label="Pending for" value={pendingFor(item.createdAt)} />
                </View>

                {overdue ? <Muted style={styles.overdueLabel}>⚠ Past its required-by time</Muted> : null}

                <View style={styles.actions}>
                  <Button label="Reject" variant="secondary" size="sm" onPress={() => setRejecting(item)} />
                  {canApproveFromList(item.approvalType) ? (
                    <Button label="Approve" size="sm" loading={approve.isPending && approve.variables === item.id} onPress={() => onApprove(item)} />
                  ) : (
                    <Button label="Review" size="sm" onPress={() => open(item)} />
                  )}
                </View>
              </Card>
            </Pressable>
          );
        }}
      />

      <RejectApprovalSheet approval={rejecting} onClose={() => setRejecting(null)} />
    </Screen>
  );
}

function StatCard({ label, value, tone }: { label: string; value: number; tone: 'warning' | 'danger' }) {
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

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  stats: { flexDirection: 'row', gap: spacing.md, marginBottom: spacing.lg },
  hidden: { marginBottom: spacing.md, textAlign: 'center' },
  statCard: { flex: 1, padding: spacing.md, borderRadius: 8, alignItems: 'center' },
  statLabel: { fontSize: typography.size.xs, textTransform: 'uppercase', marginBottom: spacing.xs },
  statValue: { fontSize: typography.size.lg, fontWeight: '700' as const },
  list: { gap: spacing.sm, paddingBottom: spacing.xl },
  badges: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  numberAndDesc: { gap: spacing.xs, marginBottom: spacing.md },
  number: { fontWeight: '600' as const, fontSize: typography.size.base },
  desc: { fontSize: typography.size.sm, color: colors.textSecondary },
  details: { gap: spacing.md, marginBottom: spacing.md, paddingBottom: spacing.md, borderBottomColor: colors.border, borderBottomWidth: 1 },
  detailRow: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center' },
  detailLabel: { fontSize: typography.size.sm },
  detailValue: { fontWeight: '600' as const },
  overdueLabel: { color: colors.danger, marginBottom: spacing.md, fontSize: typography.size.sm },
  overdueCard: { borderColor: colors.danger, borderWidth: 1 },
  actions: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end' },
});

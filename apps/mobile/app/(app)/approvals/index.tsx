import { useEffect, useState } from 'react';
import { Alert, Pressable, StyleSheet, Text, View } from 'react-native';
import { router, type Href } from 'expo-router';
import { Badge, Button, Card, Muted, Screen } from '@/components/ui';
import { FilterChips } from '@/components/FilterChips';
import { PagedList } from '@/components/PagedList';
import { RejectApprovalSheet } from '@/components/RejectApprovalSheet';
import { useApprovalCount, useApprovalList, useApproveApproval, type ApprovalRequest } from '@/hooks/use-approvals';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { approvalLabel, approvalTitle, canApproveFromList, decisionFor, isMoneyApproval, isOverdue, pendingFor, type ApprovalBox, type DecidedStatus } from '@/lib/approval-rules';
import { countLabel } from '@/lib/notification-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { colors, spacing, typography } from '@/theme';
import { formatCurrency } from '@/lib/format';
import { showToast } from '@/components/Toast';
import { confirmAlert } from '@/components/ConfirmSheet';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { useAuthStore } from '@/store/authStore';

const TEXT = {
  waiting: 'Waiting',
  sent: 'Sent',
  decided: 'Decided',
  approved: 'Approved',
  rejected: 'Rejected',
  pending: 'Waiting',
  empty: { waiting: 'No pending approvals', sent: 'You have not asked for any approval', approved: 'Nothing approved yet', rejected: 'Nothing rejected yet' },
  moneyOffEmpty: 'Nothing else to approve',
  moneyOff: 'Money approvals are not available on the phone right now.',
  failed: 'Could not load approvals.',
};

/**
 * Approvals (mobile roadmap P14): waiting on you, sent by you and decided by you, every type the
 * server has. Tap one for its page (who asked, comments, the document). Journal and payment
 * entries are approved only there, with their lines on the screen.
 */
export default function ApprovalsScreen() {
  const [box, setBox] = useState<ApprovalBox>('waiting');
  const [decided, setDecided] = useState<DecidedStatus>('APPROVED');
  const list = useApprovalList(box, decided);
  const count = useApprovalCount();
  const approve = useApproveApproval();
  const userId = useAuthStore((s) => s.user?.id);
  const readOnly = useReadOnlyPlan();
  const [rejecting, setRejecting] = useState<ApprovalRequest | null>(null);

  // With money approvals switched off for phones, journal and payment entries are not listed here.
  const moneyOff = usePhoneSwitchedOff('money-approvals');
  const rows = moneyOff ? list.rows.filter((a) => !isMoneyApproval(a.approvalType)) : list.rows;
  const hidden = list.rows.length - rows.length;
  // Every row so far is left out: the ones to show may be on a later page, which scrolling cannot ask for.
  const allHidden = hidden > 0 && rows.length === 0;
  useEffect(() => {
    if (allHidden) list.loadMore();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [allHidden, list.rows.length, list.loadingMore]);
  const open = (a: ApprovalRequest) => router.push(`/approvals/${a.id}` as Href);
  const refresh = () => {
    list.refresh();
    void count.refetch();
  };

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
      <FilterChips
        value={box}
        onChange={(v) => setBox(v as ApprovalBox)}
        options={[
          // The server's count includes the money approvals that are not listed here, so it is left out with them.
          { value: 'waiting', label: count.data && !moneyOff ? `${TEXT.waiting} (${countLabel(count.data)})` : TEXT.waiting },
          { value: 'sent', label: TEXT.sent },
          { value: 'decided', label: TEXT.decided },
        ]}
      />
      {box === 'decided' ? (
        <FilterChips
          value={decided}
          onChange={(v) => setDecided(v as DecidedStatus)}
          options={[
            { value: 'APPROVED', label: TEXT.approved },
            { value: 'REJECTED', label: TEXT.rejected },
          ]}
        />
      ) : null}
      {hidden > 0 ? <Muted style={styles.hidden}>{TEXT.moneyOff}</Muted> : null}

      <PagedList
        list={{ ...list, rows, refresh }}
        failedMessage={TEXT.failed}
        contentContainerStyle={styles.list}
        empty={{
          icon: 'checkmark-circle-outline',
          message: hidden > 0 ? TEXT.moneyOffEmpty : box === 'decided' ? TEXT.empty[decided === 'APPROVED' ? 'approved' : 'rejected'] : TEXT.empty[box],
        }}
        renderItem={(item) => {
          const overdue = item.status === 'PENDING' && isOverdue(item);
          const money = isMoneyApproval(item.approvalType);
          const decision = decisionFor(item, userId, readOnly);
          return (
            <Pressable onPress={() => open(item)} accessibilityRole="button" accessibilityLabel={`${approvalLabel(item.approvalType)} ${approvalTitle(item)}`}>
              <Card style={overdue ? styles.overdueCard : undefined}>
                <View style={styles.badges}>
                  <Badge label={approvalLabel(item.approvalType)} tone={overdue ? 'danger' : 'primary'} />
                  {money ? <Badge label="Money" tone="warning" /> : null}
                  {box !== 'waiting' ? (
                    <Badge
                      label={item.status === 'APPROVED' ? TEXT.approved : item.status === 'REJECTED' ? TEXT.rejected : TEXT.pending}
                      tone={item.status === 'APPROVED' ? 'success' : item.status === 'REJECTED' ? 'danger' : 'warning'}
                    />
                  ) : null}
                </View>
                <View style={styles.numberAndDesc}>
                  {item.documentNumber ? <Muted style={styles.number}>{item.documentNumber}</Muted> : null}
                  {item.description ? <Text style={styles.desc} numberOfLines={2}>{item.description}</Text> : null}
                </View>

                <View style={styles.details}>
                  {item.amount != null ? <DetailRow label="Amount" value={formatCurrency(Number(item.amount))} /> : null}
                  {box !== 'sent' && item.requester?.name ? <DetailRow label="Asked by" value={item.requester.name} /> : null}
                  {box === 'sent' && item.approver?.name ? <DetailRow label="Asked of" value={item.approver.name} /> : null}
                  {item.status === 'PENDING' ? <DetailRow label="Pending for" value={pendingFor(item.createdAt)} /> : null}
                </View>

                {overdue ? <Muted style={styles.overdueLabel}>Past its required-by time</Muted> : null}

                {decision.kind === 'decide' ? (
                  <View style={styles.actions}>
                    <Button label="Reject" variant="secondary" size="sm" onPress={() => setRejecting(item)} />
                    {canApproveFromList(item.approvalType) ? (
                      <Button label="Approve" size="sm" loading={approve.isPending && approve.variables === item.id} onPress={() => onApprove(item)} />
                    ) : (
                      <Button label="Review" size="sm" onPress={() => open(item)} />
                    )}
                  </View>
                ) : decision.kind !== 'decided' ? (
                  <Muted style={styles.note}>{decision.note}</Muted>
                ) : null}
              </Card>
            </Pressable>
          );
        }}
      />

      <RejectApprovalSheet approval={rejecting} onClose={() => setRejecting(null)} />
    </Screen>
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
  hidden: { marginBottom: spacing.md, textAlign: 'center' },
  list: { gap: spacing.sm, paddingBottom: spacing.xl },
  badges: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm },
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
  note: { fontSize: typography.size.sm },
});

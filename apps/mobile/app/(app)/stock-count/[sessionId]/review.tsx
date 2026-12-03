import { useMemo, useState } from 'react';
import { Alert, FlatList, Modal, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge, Button, Card, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import {
  countProgress,
  isCountable,
  isSubmittable,
  useApproveStocktake,
  usePostStocktake,
  useRejectStocktake,
  useStocktake,
  useSubmitStocktake,
} from '@/hooks/use-stock-count';
import { useAuthStore } from '@/store/authStore';
import { hasPermission } from '@/lib/permissions';
import { getApiErrorMessage } from '@/lib/api-error';
import { showToast } from '@/components/Toast';
import { colors, spacing, typography } from '@/theme';
import { confirmAlert } from '@/components/ConfirmSheet';

export default function StockCountReviewScreen() {
  const params = useLocalSearchParams<{ sessionId: string | string[] }>();
  const id = (Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useStocktake(id);
  const submit = useSubmitStocktake();
  const approve = useApproveStocktake();
  const reject = useRejectStocktake();
  const post = usePostStocktake();
  const [rejecting, setRejecting] = useState(false);
  const [reason, setReason] = useState('');
  const stocktake = query.data;
  const items = useMemo(() => stocktake?.items ?? [], [stocktake]);
  const progress = countProgress(items);
  // Differences first, then uncounted, then matches.
  const rows = useMemo(
    () =>
      [...items].sort((a, b) => {
        const rank = (i: (typeof items)[number]) => (!i.counted ? 1 : i.countedQty !== i.expectedQty ? 0 : 2);
        return rank(a) - rank(b) || a.productCode.localeCompare(b.productCode);
      }),
    [items],
  );
  const isApprover = !!stocktake && stocktake.approvalAssigneeId === user?.id;
  // The API needs shop:write to count or submit, and refuses a submit by the assigned approver.
  const canSubmit = hasPermission(user, 'shop:write') && !isApprover;

  async function run(action: () => Promise<unknown>, failure: string, success: string) {
    try {
      await action();
      showToast(success);
    } catch (err) {
      Alert.alert(failure, getApiErrorMessage(err));
    }
  }

  function onSubmit() {
    if (!stocktake) return;
    if (progress.uncounted > 0) {
      // The API would record uncounted lines as zero and write that stock off when posted.
      Alert.alert(
        'Count is not finished',
        `${progress.uncounted} item${progress.uncounted === 1 ? ' has' : 's have'} not been counted. Enter a quantity for every item (0 if there is none) before submitting.`,
      );
      return;
    }
    confirmAlert(
      'Submit for approval',
      `${progress.variances} of ${progress.total} items differ from the system quantity. After submitting you can no longer change the count. Continue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Submit', onPress: () => void run(() => submit.mutateAsync(stocktake.id), 'Not submitted', 'Sent for approval') },
      ],
    );
  }

  function onApprove() {
    if (!stocktake) return;
    confirmAlert('Approve count', `Approve ${stocktake.sessionNumber} with ${progress.variances} difference${progress.variances === 1 ? '' : 's'}?`, [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Approve', onPress: () => void run(() => approve.mutateAsync(stocktake.id), 'Not approved', 'Count approved') },
    ]);
  }

  function onPost() {
    if (!stocktake) return;
    confirmAlert(
      'Post adjustments',
      'This changes stock to the counted quantities and cannot be undone. Continue?',
      [
        { text: 'Cancel', style: 'cancel' },
        { text: 'Post', style: 'destructive', onPress: () => void run(() => post.mutateAsync(stocktake.id), 'Not posted', 'Adjustments posted. Stock updated.') },
      ],
    );
  }

  async function confirmReject() {
    if (!stocktake) return;
    const text = reason.trim();
    if (!text) {
      Alert.alert('Reason required', 'Say why this count is being rejected.');
      return;
    }
    try {
      await reject.mutateAsync({ id: stocktake.id, reason: text });
      setRejecting(false);
      showToast('Count rejected');
    } catch (err) {
      Alert.alert('Not rejected', getApiErrorMessage(err));
    }
  }

  return (
    <PermissionGate permission="shop:read">
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message="Could not load this stock count." onRetry={() => query.refetch()} />
        ) : !stocktake ? (
          <EmptyState icon="clipboard-outline" message="This stock count was not found." />
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.title}>{stocktake.sessionNumber}</Text>
              <StatusBadge status={stocktake.status} label={stocktake.status.replace(/_/g, ' ')} />
            </View>
            <View style={styles.summary}>
              <Badge label={`${progress.counted}/${progress.total} counted`} tone={progress.uncounted ? 'warning' : 'success'} />
              <Badge label={`${progress.variances} difference${progress.variances === 1 ? '' : 's'}`} tone={progress.variances ? 'danger' : 'success'} />
            </View>
            {stocktake.status === 'REJECTED' && stocktake.rejectionReason ? (
              <Card>
                <Subtitle>Rejected</Subtitle>
                <Muted>{stocktake.rejectionReason}</Muted>
              </Card>
            ) : null}

            <FlatList
              style={styles.list}
              data={rows}
              keyExtractor={(item) => item.id}
              refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
              ListEmptyComponent={<EmptyState message="This count has no products." />}
              renderItem={({ item }) => {
                const variance = item.countedQty - item.expectedQty;
                return (
                  <Card>
                    <Text style={styles.code}>{item.productCode}</Text>
                    <Muted>{item.description}</Muted>
                    <View style={styles.figures}>
                      <Muted>{`System ${item.expectedQty}`}</Muted>
                      <Muted>{item.counted ? `Counted ${item.countedQty}` : 'Not counted'}</Muted>
                      {item.counted ? (
                        <Text style={[styles.variance, variance !== 0 && styles.varianceOff]}>
                          {variance === 0 ? 'Match' : `${variance > 0 ? '+' : ''}${variance}`}
                        </Text>
                      ) : (
                        <Text style={[styles.variance, styles.varianceOff]}>—</Text>
                      )}
                    </View>
                  </Card>
                );
              }}
            />

            <View style={styles.footer}>
              {isSubmittable(stocktake.status) && !canSubmit ? (
                <Muted>
                  {isApprover
                    ? 'You approve this count. The person counting submits it.'
                    : 'Counting and submitting need stock permissions.'}
                </Muted>
              ) : isSubmittable(stocktake.status) ? (
                <>
                  {stocktake.status === 'REJECTED' ? (
                    <Muted>
                      A rejected count cannot be changed. Submit it again as it is, or start a new count to recount.
                    </Muted>
                  ) : null}
                  {isCountable(stocktake.status) ? (
                    <Button label="Back to counting" variant="secondary" onPress={() => router.replace(`/stock-count/${id}` as Href)} />
                  ) : null}
                  <Button
                    label={stocktake.status === 'REJECTED' ? 'Submit again' : 'Submit for approval'}
                    onPress={onSubmit}
                    loading={submit.isPending}
                  />
                </>
              ) : stocktake.status === 'PENDING_APPROVAL' ? (
                isApprover ? (
                  <>
                    <Button label="Reject" variant="secondary" onPress={() => { setReason(''); setRejecting(true); }} />
                    <Button label="Approve" onPress={onApprove} loading={approve.isPending} />
                  </>
                ) : (
                  <Muted>Waiting for the approver. Stock is not changed until the count is approved and posted.</Muted>
                )
              ) : stocktake.status === 'APPROVED' ? (
                hasPermission(user, 'shop:write') ? (
                  <Button label="Post adjustments" variant="danger" onPress={onPost} loading={post.isPending} />
                ) : (
                  <Muted>Approved. Someone with stock permissions needs to post the adjustments.</Muted>
                )
              ) : stocktake.status === 'POSTED' ? (
                <Muted>Posted. Stock now matches the counted quantities.</Muted>
              ) : null}
            </View>
          </>
        )}

        <Modal visible={rejecting} transparent animationType="fade" onRequestClose={() => setRejecting(false)}>
          <View style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Subtitle>Reject this count</Subtitle>
              <Input placeholder="Reason" value={reason} onChangeText={setReason} autoFocus multiline />
              <View style={styles.modalActions}>
                <Button label="Cancel" variant="secondary" size="sm" onPress={() => setRejecting(false)} />
                <Button label="Reject" variant="danger" size="sm" loading={reject.isPending} onPress={confirmReject} />
              </View>
            </View>
          </View>
        </Modal>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', marginBottom: spacing.sm },
  title: { fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  summary: { flexDirection: 'row', gap: spacing.sm, marginBottom: spacing.sm },
  list: { flex: 1 },
  code: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  figures: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', marginTop: spacing.sm },
  variance: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.success },
  varianceOff: { color: colors.danger },
  footer: { paddingVertical: spacing.sm, gap: spacing.sm },
  modalBackdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  modalCard: { backgroundColor: colors.card, borderRadius: 12, padding: spacing.lg, gap: spacing.md },
  modalActions: { flexDirection: 'row', gap: spacing.sm },
});

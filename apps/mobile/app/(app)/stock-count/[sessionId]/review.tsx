import { useMemo, useState } from 'react';
import { Alert, FlatList, KeyboardAvoidingView, Pressable, RefreshControl, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { AppModal } from '@/components/AppModal';
import { PermissionGate } from '@/components/PermissionGate';
import { ListSkeleton } from '@/components/ListSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StatusBadge } from '@/components/StatusBadge';
import { Badge, Button, Card, EmptyState, Input, Muted, Screen, Subtitle } from '@/components/ui';
import {
  useApproveStocktake,
  useCancelStocktake,
  usePostStocktake,
  useRejectStocktake,
  useStocktake,
  useSubmitStocktake,
} from '@/hooks/use-stock-count';
import { useAuthStore } from '@/store/authStore';
import { hasAnyPermission, hasPermission } from '@/lib/permissions';
import { NOT_KNOWN_WORDS, settleAction } from '@/lib/action-outcome';
import { getApiErrorMessage } from '@/lib/api-error';
import { showToast } from '@/components/Toast';
import { colors, spacing, typography } from '@/theme';
import { confirmAlert } from '@/components/ConfirmSheet';
import {
  countingOrder,
  countProgress,
  countTitle,
  difference,
  differingLines,
  FLAG_LABEL,
  inRecount,
  isCancellable,
  isCountable,
  isUncountedError,
  linesMissingReason,
  REASONS,
  reasonsBody,
  reviewOrder,
  statusLabel,
  type StocktakeItem,
  type VarianceReason,
} from '@/lib/stock-count';

type ReasonDialog = 'reject' | 'cancel' | null;

const signed = (n: number) => `${n > 0 ? '+' : ''}${n}`;

export default function StockCountReviewScreen() {
  const params = useLocalSearchParams<{ sessionId: string | string[] }>();
  const id = (Array.isArray(params.sessionId) ? params.sessionId[0] : params.sessionId) ?? '';
  const user = useAuthStore((s) => s.user);
  const query = useStocktake(id);
  const submit = useSubmitStocktake();
  const approve = useApproveStocktake();
  const reject = useRejectStocktake();
  const cancel = useCancelStocktake();
  const post = usePostStocktake();
  const [dialog, setDialog] = useState<ReasonDialog>(null);
  const [reason, setReason] = useState('');
  // The approver's reason for each differing line.
  const [reasons, setReasons] = useState<Record<string, VarianceReason | undefined>>({});
  const stocktake = query.data;
  const items = useMemo(() => stocktake?.items ?? [], [stocktake]);
  const status = stocktake?.status ?? '';
  const counting = isCountable(status);
  const progress = stocktake ? countProgress(stocktake) : { total: 0, counted: 0, uncounted: 0 };
  const recount = inRecount(items);
  const differing = useMemo(() => differingLines(items), [items]);
  const showSystemTotals = !counting || (!!stocktake && stocktake.approvalAssigneeId === user?.id);
  // While counting, the system quantity is hidden, so the lines show only what was counted.
  const rows = useMemo(() => (counting ? countingOrder(items) : reviewOrder(items)), [counting, items]);
  const isApprover = !!stocktake && stocktake.approvalAssigneeId === user?.id;
  const canWrite = hasPermission(user, 'shop:write');
  const canCount = hasAnyPermission(user, 'shop:write', 'stock_count:write');
  // The API needs one of the two to count or submit, and refuses a submit by the assigned approver. Posting needs shop:write.
  const canSubmit = canCount && !isApprover;

  async function run(action: () => Promise<unknown>, failure: string, success: string) {
    try {
      await action();
      showToast(success);
    } catch (err) {
      Alert.alert(failure, getApiErrorMessage(err));
    }
  }

  /** For what changes stock: a lost answer is not a refusal, so the count is read again. */
  async function runPosting(action: () => Promise<unknown>, failure: string, success: string) {
    try {
      await action();
      showToast(success);
    } catch (err) {
      const end = await settleAction(err, async () => (await query.refetch()).data?.status === 'POSTED');
      if (end === 'done') showToast(success);
      else if (end === 'unknown') Alert.alert('Not known yet', NOT_KNOWN_WORDS);
      else Alert.alert(failure, getApiErrorMessage(err));
    }
  }

  /** Records the lines not counted as 0, after the person has agreed that is what they want. */
  function askSetRestToZero(uncounted: number) {
    if (!stocktake) return;
    confirmAlert(
      'Set the rest to 0?',
      `${uncounted} item${uncounted === 1 ? ' has' : 's have'} not been counted. If you carry on, ${uncounted === 1 ? 'it is' : 'they are'} recorded as 0 on the shelf, and the approver may write that stock off. Count ${uncounted === 1 ? 'it' : 'them'} first unless there really is none.`,
      [
        { text: 'Keep counting', style: 'cancel' },
        {
          text: 'Set the rest to 0 and submit',
          style: 'destructive',
          onPress: () => void run(() => submit.mutateAsync({ id: stocktake.id, zeroUncounted: true }), 'Not submitted', 'Sent for approval'),
        },
      ],
    );
  }

  function onSubmit() {
    if (!stocktake) return;
    if (progress.uncounted > 0) {
      askSetRestToZero(progress.uncounted);
      return;
    }
    confirmAlert('Submit for approval', 'After submitting you can no longer change the count. Stock is not changed until the approver approves it. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Submit',
        onPress: () => {
          void (async () => {
            try {
              await submit.mutateAsync({ id: stocktake.id });
              showToast('Sent for approval');
            } catch (err) {
              // The server found lines still uncounted (the count changed meanwhile): ask the same question.
              const body = (err as { response?: { data?: unknown } }).response?.data;
              if (isUncountedError(body)) {
                await query.refetch();
                Alert.alert('Count is not finished', getApiErrorMessage(err));
              } else {
                Alert.alert('Not submitted', getApiErrorMessage(err));
              }
            }
          })();
        },
      },
    ]);
  }

  function onApprove() {
    if (!stocktake) return;
    const missing = linesMissingReason(items, reasons);
    if (missing.length > 0) {
      Alert.alert('Give a reason for each difference', `${missing.length} line${missing.length === 1 ? ' needs' : 's need'} a reason: ${missing.slice(0, 3).map((i) => i.productCode).join(', ')}${missing.length > 3 ? ', …' : ''}.`);
      return;
    }
    confirmAlert(
      'Approve and post',
      `${differing.length} difference${differing.length === 1 ? '' : 's'} will be posted: stock changes to the counted quantities. This cannot be undone. Continue?`,
      [
        { text: 'Cancel', style: 'cancel' },
        {
          text: 'Approve and post',
          style: 'destructive',
          onPress: () => void runPosting(() => approve.mutateAsync({ id: stocktake.id, reasons: reasonsBody(items, reasons) }), 'Not approved', 'Approved and posted. Stock updated.'),
        },
      ],
    );
  }

  /** For a count approved before approving also posted. */
  function onPost() {
    if (!stocktake) return;
    confirmAlert('Post adjustments', 'This changes stock to the counted quantities and cannot be undone. Continue?', [
      { text: 'Cancel', style: 'cancel' },
      { text: 'Post', style: 'destructive', onPress: () => void runPosting(() => post.mutateAsync(stocktake.id), 'Not posted', 'Adjustments posted. Stock updated.') },
    ]);
  }

  function openDialog(which: Exclude<ReasonDialog, null>) {
    setReason('');
    setDialog(which);
  }

  async function confirmDialog() {
    if (!stocktake || !dialog) return;
    const text = reason.trim();
    if (!text) {
      Alert.alert('Reason required', dialog === 'reject' ? 'Say why this count is sent back.' : 'Say why this count is cancelled.');
      return;
    }
    try {
      if (dialog === 'reject') {
        await reject.mutateAsync({ id: stocktake.id, reason: text });
        showToast('Sent back for a recount');
      } else {
        await cancel.mutateAsync({ id: stocktake.id, reason: text });
        showToast('Count cancelled');
      }
      setDialog(null);
    } catch (err) {
      // The server decides who may cancel; its answer says why not.
      Alert.alert(dialog === 'reject' ? 'Not sent back' : 'Not cancelled', getApiErrorMessage(err));
    }
  }

  function renderLine({ item }: { item: StocktakeItem }) {
    // While counting only the approver may see what the system holds. A serial-numbered line comes back with its
    // system quantity once counted (the counter must name the serials), but it is not shown here.
    const showSystem = !counting || isApprover;
    const diff = showSystem ? difference(item) : null;
    const needsReason = isApprover && status === 'PENDING_APPROVAL' && diff !== null && diff !== 0;
    return (
      <Card>
        <View style={styles.lineHead}>
          <View style={styles.lineText}>
            <Text style={styles.code}>{item.productCode}</Text>
            <Muted>{item.description}</Muted>
          </View>
          {item.flag && item.flag !== 'NORMAL' && showSystem ? <Badge label={FLAG_LABEL[item.flag]} tone={item.flag === 'LARGE' ? 'warning' : 'danger'} /> : null}
        </View>
        <View style={styles.figures}>
          {/* The system quantity appears only when the API sends it: not to the counter while counting. */}
          {showSystem && item.expectedQty !== null ? <Muted>{`System ${item.expectedQty}`}</Muted> : null}
          <Muted>{item.counted ? `Counted ${item.countedQty}` : item.recountRequired ? 'To recount' : 'Not counted'}</Muted>
          {diff !== null ? (
            <Text style={[styles.variance, diff !== 0 && styles.varianceOff]}>{diff === 0 ? 'Match' : signed(diff)}</Text>
          ) : !item.counted ? (
            <Text style={[styles.variance, styles.varianceOff]}>—</Text>
          ) : null}
        </View>
        {needsReason ? (
          <View style={styles.reasonBlock}>
            <Muted>Why does it differ?</Muted>
            <View style={styles.chips} accessibilityRole="radiogroup">
              {REASONS.map((r) => {
                const selected = reasons[item.id] === r.value;
                return (
                  <Pressable
                    key={r.value}
                    onPress={() => setReasons((prev) => ({ ...prev, [item.id]: r.value }))}
                    style={[styles.chip, selected && styles.chipSelected]}
                    accessibilityRole="radio"
                    accessibilityState={{ selected }}
                    accessibilityLabel={`${r.label} for ${item.productCode}`}
                  >
                    <Text style={[styles.chipText, selected && styles.chipTextSelected]}>{r.label}</Text>
                  </Pressable>
                );
              })}
            </View>
          </View>
        ) : item.approvalReason && !counting ? (
          <Muted>{`Reason: ${REASONS.find((r) => r.value === item.approvalReason)?.label ?? item.approvalReason}`}</Muted>
        ) : null}
      </Card>
    );
  }

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <Screen style={styles.screen}>
        {query.isLoading ? (
          <ListSkeleton />
        ) : query.isError ? (
          <ErrorState message={getApiErrorMessage(query.error, 'Could not load this stock count.')} onRetry={() => query.refetch()} />
        ) : !stocktake ? (
          <EmptyState icon="clipboard-outline" message="This stock count was not found." />
        ) : (
          <>
            <View style={styles.header}>
              <Text style={styles.title} numberOfLines={1}>{countTitle(stocktake)}</Text>
              <StatusBadge status={status} label={statusLabel(status)} />
            </View>
            <View style={styles.summary}>
              <Muted>{stocktake.sessionNumber}</Muted>
              <Badge label={`${progress.counted}/${progress.total} counted`} tone={progress.uncounted ? 'warning' : 'success'} />
              {showSystemTotals ? <Badge label={`${differing.length} difference${differing.length === 1 ? '' : 's'}`} tone={differing.length ? 'danger' : 'success'} /> : null}
            </View>
            {status === 'REJECTED' ? (
              <Card style={styles.card}>
                <Subtitle>Recount required</Subtitle>
                {stocktake.rejectionReason ? <Text style={styles.text}>{stocktake.rejectionReason}</Text> : null}
                {recount ? <Muted>Count again only the lines marked “To recount”, then submit.</Muted> : null}
              </Card>
            ) : null}
            {status === 'CANCELLED' && stocktake.cancelReason ? (
              <Card style={styles.card}>
                <Subtitle>Cancelled</Subtitle>
                <Text style={styles.text}>{stocktake.cancelReason}</Text>
              </Card>
            ) : null}
            {counting ? <Muted style={styles.hint}>The system quantity stays hidden until you submit, so the count is what is really on the shelf.</Muted> : null}

            <FlatList
              style={styles.list}
              data={rows}
              keyExtractor={(item) => item.id}
              keyboardShouldPersistTaps="handled"
              initialNumToRender={12}
              windowSize={7}
              refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} />}
              ListEmptyComponent={<EmptyState message="This count has no products." />}
              renderItem={renderLine}
            />

            <View style={styles.footer}>
              {counting ? (
                !canSubmit ? (
                  <Muted>{isApprover ? 'You approve this count. The person counting submits it.' : 'Counting and submitting need stock permissions.'}</Muted>
                ) : (
                  <>
                    <Button label="Back to counting" variant="secondary" onPress={() => router.replace(`/stock-count/${id}` as Href)} />
                    <Button label={status === 'REJECTED' ? 'Submit the recount' : 'Submit for approval'} onPress={onSubmit} loading={submit.isPending} />
                  </>
                )
              ) : status === 'PENDING_APPROVAL' ? (
                isApprover ? (
                  <>
                    <Muted>{differing.length ? 'Give a reason for each difference, then approve. Approving posts the adjustments and cannot be undone.' : 'Nothing differs. Approving posts the count.'}</Muted>
                    <Button label="Send back for a recount" variant="secondary" onPress={() => openDialog('reject')} />
                    <Button label="Approve and post" onPress={onApprove} loading={approve.isPending} />
                  </>
                ) : (
                  <Muted>Waiting for the approver. Stock is not changed until the count is approved.</Muted>
                )
              ) : status === 'APPROVED' ? (
                canWrite ? (
                  <Button label="Post adjustments" variant="danger" onPress={onPost} loading={post.isPending} />
                ) : (
                  <Muted>Approved. Someone with stock permissions needs to post the adjustments.</Muted>
                )
              ) : status === 'POSTED' ? (
                <Muted>Posted. Stock was adjusted by the differences. A mistake is corrected with a new count.</Muted>
              ) : status === 'CANCELLED' ? (
                <Muted>Cancelled. Nothing was changed.</Muted>
              ) : null}
              {canCount && isCancellable(status) ? <Button label="Cancel this count" variant="ghost" onPress={() => openDialog('cancel')} /> : null}
            </View>
          </>
        )}

        <AppModal visible={dialog !== null} transparent animationType="fade" onRequestClose={() => setDialog(null)}>
          <KeyboardAvoidingView behavior="padding" style={styles.modalBackdrop}>
            <View style={styles.modalCard}>
              <Subtitle>{dialog === 'reject' ? 'Send back for a recount' : 'Cancel this count'}</Subtitle>
              <Muted>
                {dialog === 'reject'
                  ? 'The counter counts again. The figures given so far are kept in the count history.'
                  : 'Nothing is posted and its products can be counted again.'}
              </Muted>
              <Input placeholder="Reason" value={reason} onChangeText={setReason} autoFocus multiline accessibilityLabel="Reason" />
              <View style={styles.modalActions}>
                <Button label="Back" variant="secondary" size="sm" onPress={() => setDialog(null)} />
                <Button
                  label={dialog === 'reject' ? 'Send back' : 'Cancel count'}
                  variant="danger"
                  size="sm"
                  loading={reject.isPending || cancel.isPending}
                  onPress={() => void confirmDialog()}
                />
              </View>
            </View>
          </KeyboardAvoidingView>
        </AppModal>
      </Screen>
    </PermissionGate>
  );
}

const styles = StyleSheet.create({
  screen: { paddingBottom: 0 },
  header: { flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: spacing.sm, marginBottom: spacing.xs },
  title: { flex: 1, fontSize: typography.size.lg, fontWeight: typography.weight.semibold as '600', color: colors.text },
  summary: { flexDirection: 'row', alignItems: 'center', flexWrap: 'wrap', gap: spacing.sm, marginBottom: spacing.sm },
  card: { gap: spacing.sm, marginBottom: spacing.sm },
  text: { color: colors.text, fontSize: typography.size.base, lineHeight: 20 },
  hint: { marginBottom: spacing.sm },
  list: { flex: 1 },
  lineHead: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  lineText: { flex: 1 },
  code: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.text },
  figures: { flexDirection: 'row', justifyContent: 'space-between', alignItems: 'center', gap: spacing.sm, marginTop: spacing.sm },
  variance: { fontSize: typography.size.base, fontWeight: typography.weight.semibold as '600', color: colors.success },
  varianceOff: { color: colors.danger },
  reasonBlock: { gap: spacing.xs, marginTop: spacing.sm },
  chips: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // 44dp tall: a comfortable tap on a phone.
  chip: { minHeight: 44, justifyContent: 'center', paddingHorizontal: spacing.md, borderRadius: 22, borderWidth: 1, borderColor: colors.border, backgroundColor: colors.card },
  chipSelected: { borderColor: colors.primary, backgroundColor: colors.primaryLight },
  chipText: { fontSize: typography.size.sm, color: colors.text },
  chipTextSelected: { color: colors.primary, fontWeight: typography.weight.semibold as '600' },
  footer: { paddingVertical: spacing.sm, gap: spacing.sm },
  modalBackdrop: { flex: 1, justifyContent: 'center', padding: spacing.lg, backgroundColor: colors.overlay },
  modalCard: { backgroundColor: colors.card, borderRadius: 12, padding: spacing.lg, gap: spacing.md },
  modalActions: { flexDirection: 'row', gap: spacing.sm, justifyContent: 'flex-end' },
});

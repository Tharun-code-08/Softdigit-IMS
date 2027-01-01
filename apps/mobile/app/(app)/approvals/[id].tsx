import { useEffect, useState } from 'react';
import { ActivityIndicator, Alert, ScrollView, StyleSheet, Text, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Badge, Button, Card, EmptyState, Input, Muted, Screen, Subtitle, KeyboardAvoider } from '@/components/ui';
import { RejectApprovalSheet } from '@/components/RejectApprovalSheet';
import { confirmAlert } from '@/components/ConfirmSheet';
import { showToast } from '@/components/Toast';
import { NotOnThisPhone } from '@/components/Unavailable';
import { EntryLines } from '@/components/EntryLines';
import { useEntry } from '@/hooks/use-entries';
import { useUsableApps } from '@/hooks/use-apps';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useAuthStore } from '@/store/authStore';
import { usePhoneSwitchedOff } from '@/hooks/use-phone-switches';
import { sendApprovalComment, useApproval, useApprovalComments, useApproveApproval } from '@/hooks/use-approvals';
import { useSaveOnce } from '@/hooks/use-save-once';
import { UnknownSavePanel } from '@/components/UnknownSavePanel';
import { approvalKeys } from '@/lib/query-keys';
import { approvalLabel, approvalTitle, approveHint, commentProblem, decisionFor, documentNote, documentRoute, isMoneyApproval, isOverdue, needsCountReview, pendingFor } from '@/lib/approval-rules';
import { getApiErrorMessage } from '@/lib/api-error';
import { formatCurrency, formatDate } from '@/lib/format';
import { colors, spacing, typography } from '@/theme';

/**
 * One approval (mobile roadmap P14): what it is, who asked and when, the amount and description,
 * the comment thread, and Approve / Reject. A journal or payment entry shows every line above
 * Approve, and asks "Confirm it's you"
 * when approved (the server requires it from the phone; the API client handles the prompt).
 */
export default function ApprovalScreen() {
  const { id } = useLocalSearchParams<{ id: string }>();
  const approval = useApproval(id);
  const comments = useApprovalComments(id);
  const approve = useApproveApproval();
  const qc = useQueryClient();
  const commentSave = useSaveOnce<{ comment: string }, void>({
    form: id ? `approval-comment:${id}` : null,
    send: (body, key) => sendApprovalComment(id ?? '', body.comment, key),
    onSaved: () => qc.invalidateQueries({ queryKey: approvalKeys.comments(id ?? '') }),
    quiet: true,
  });
  const moneyOff = usePhoneSwitchedOff('money-approvals');
  const userId = useAuthStore((s) => s.user?.id);
  const opensCrm = useUsableApps().includes('crm');
  const readOnly = useReadOnlyPlan();
  const type = approval.data?.approvalType;
  const entryKind = type === 'JOURNAL_ENTRY' || type === 'PAYMENT_ENTRY' ? type : null;
  const entry = useEntry(entryKind ?? 'JOURNAL_ENTRY', approval.data?.referenceId, !!entryKind && !moneyOff);
  const [comment, setComment] = useState('');
  const [commentError, setCommentError] = useState<string | null>(null);
  const [rejecting, setRejecting] = useState(false);
  // The page stays open after a comment is saved: clear the box and be ready for the next one.
  const { phase: commentPhase, again: nextComment } = commentSave;
  useEffect(() => {
    if (commentPhase !== 'saved') return;
    setComment('');
    nextComment();
  }, [commentPhase, nextComment]);
  // A comment held from an earlier visit: the box holds what was sent, and keeps it when the key was used for another.
  useEffect(() => {
    if (commentSave.unknown) setComment(commentSave.unknown.body.comment);
    // Once for each held save.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [commentSave.unknown?.firstSentAt]);

  if (approval.isPending) {
    return <Screen><View style={styles.loading}><ActivityIndicator color={colors.primary} /></View></Screen>;
  }
  if (approval.isError || !approval.data) {
    return <Screen><EmptyState icon="alert-circle-outline" message={getApiErrorMessage(approval.error, 'Could not load this approval.')} /></Screen>;
  }

  const a = approval.data;
  const pending = a.status === 'PENDING';
  const money = isMoneyApproval(a.approvalType);
  // Reached from a notification or a link too, so the entry is checked here, not only in the list.
  if (money && moneyOff) return <NotOnThisPhone />;
  // An entry is shown here, line by line, so it has no button of its own.
  const route = entryKind ? null : documentRoute(a, opensCrm);
  const note = documentNote(a, opensCrm);
  const decision = decisionFor(a, userId, readOnly);
  // Money is not approved unseen. A role without the ledger is told so, and the server decides.
  const unseen = !!entryKind && (entry.view ? entry.view.unresolved : !entry.forbidden);
  const hint = approveHint(a.approvalType);
  // A stock count is approved on its own review screen, with a reason for each difference.
  const countReview = needsCountReview(a.approvalType) && route;

  function onApprove() {
    const amount = a.amount != null ? ` for ${formatCurrency(Number(a.amount))}` : '';
    confirmAlert('Approve', `Approve ${approvalTitle(a)}${amount}?`, [
      { text: 'Cancel', style: 'cancel' },
      {
        text: 'Approve',
        onPress: async () => {
          try {
            await approve.mutateAsync(a.id);
            showToast('Approved');
            router.back();
          } catch (err) {
            Alert.alert('Not approved', getApiErrorMessage(err, 'Could not approve this request.'));
          }
        },
      },
    ]);
  }

  async function onComment() {
    const problem = commentProblem(comment);
    if (problem) return setCommentError(problem);
    await commentSave.submit({ comment: comment.trim() });
  }

  // While it is not known whether a comment was added, the box shows what was sent.
  const shownComment = commentSave.unknown ? commentSave.unknown.body.comment : comment;
  const shownCommentError = commentError ?? commentSave.refusal?.message;

  return (
    <Screen>
      <KeyboardAvoider>
        <ScrollView contentContainerStyle={styles.body} keyboardShouldPersistTaps="handled">
          <View style={styles.badges}>
            <Badge label={approvalLabel(a.approvalType)} tone="primary" />
            {money ? <Badge label="Money" tone="warning" /> : null}
            {!pending ? <Badge label={a.status === 'APPROVED' ? 'Approved' : 'Rejected'} tone={a.status === 'APPROVED' ? 'success' : 'danger'} /> : null}
          </View>
          <Text style={styles.title} accessibilityRole="header">{approvalTitle(a)}</Text>

          <Card style={styles.card}>
            {a.amount != null ? <Row label="Amount" value={formatCurrency(Number(a.amount))} strong /> : null}
            {a.requester?.name ? <Row label="Asked by" value={a.requester.name} /> : null}
            <Row label="Asked on" value={formatDate(a.createdAt)} />
            {pending ? <Row label="Pending for" value={pendingFor(a.createdAt)} /> : null}
            {a.requiredAt ? <Row label="Needed by" value={formatDate(a.requiredAt)} danger={pending && isOverdue(a)} /> : null}
            {a.rejectionReason ? <Row label="Reason" value={a.rejectionReason} /> : null}
          </Card>

          {a.description ? (
            <Card style={styles.card}>
              <Subtitle>Description</Subtitle>
              <Text style={styles.text}>{a.description}</Text>
            </Card>
          ) : null}

          {route && !(pending && countReview) ? <Button label="Open the document" icon="document-text-outline" variant="secondary" onPress={() => router.push(route as Href)} /> : null}
          {note ? <Muted>{note}</Muted> : null}
          {entryKind ? <EntryLines entry={entry} /> : null}

          <Card style={styles.card}>
            <Subtitle>Comments</Subtitle>
            {comments.isPending ? (
              <ActivityIndicator color={colors.primary} />
            ) : (comments.data ?? []).length === 0 ? (
              <Muted>No comments yet.</Muted>
            ) : (
              (comments.data ?? []).map((c) => (
                <View key={c.id} style={styles.comment}>
                  <Text style={styles.commentWho}>{c.user?.name ?? 'Someone'} · {formatDate(c.createdAt)}</Text>
                  <Text style={styles.text}>{c.comment}</Text>
                </View>
              ))
            )}
            {readOnly ? null : (
              <>
                <Input
                  placeholder="Add a comment"
                  value={shownComment}
                  onChangeText={(v) => { setComment(v); setCommentError(null); commentSave.clearRefusal(); }}
                  editable={!commentSave.locked}
                  multiline
                  accessibilityLabel="Add a comment"
                />
                {shownCommentError ? <Text style={styles.error} accessibilityRole="alert">{shownCommentError}</Text> : null}
                {commentSave.unknown ? (
                  <UnknownSavePanel
                    save={commentSave}
                    what="comment"
                    onStartOver={() => {
                      setComment('');
                      setCommentError(null);
                    }}
                  />
                ) : (
                  <Button label="Add comment" variant="secondary" size="sm" loading={commentSave.busy} disabled={!commentSave.ready} onPress={() => void onComment()} />
                )}
              </>
            )}
          </Card>

          {decision.kind === 'decide' ? (
            <>
              {hint ? <Muted style={styles.hint}>{hint}</Muted> : null}
              <View style={styles.actions}>
                <View style={styles.flex}><Button label="Reject" variant="secondary" fullWidth onPress={() => setRejecting(true)} /></View>
                <View style={styles.flex}>
                  {countReview ? (
                    <Button label="Review and approve" fullWidth onPress={() => router.push(route as Href)} />
                  ) : (
                    <Button label="Approve" fullWidth loading={approve.isPending} disabled={unseen} onPress={onApprove} />
                  )}
                </View>
              </View>
            </>
          ) : decision.kind !== 'decided' ? (
            <Muted style={styles.hint}>{decision.note}</Muted>
          ) : null}
        </ScrollView>
      </KeyboardAvoider>
      <RejectApprovalSheet approval={rejecting ? a : null} onClose={() => setRejecting(false)} onRejected={() => router.back()} />
    </Screen>
  );
}

function Row({ label, value, strong, danger }: { label: string; value: string; strong?: boolean; danger?: boolean }) {
  return (
    <View style={styles.row}>
      <Muted style={styles.rowLabel}>{label}</Muted>
      <Text style={[styles.rowValue, strong && styles.strong, danger && styles.danger]}>{value}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  flex: { flex: 1 },
  loading: { paddingVertical: spacing.xl, alignItems: 'center' },
  body: { gap: spacing.md, paddingBottom: spacing.xl },
  badges: { flexDirection: 'row', gap: spacing.sm, flexWrap: 'wrap' },
  title: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text },
  card: { gap: spacing.sm },
  row: { flexDirection: 'row', justifyContent: 'space-between', gap: spacing.md },
  rowLabel: { fontSize: typography.size.sm },
  rowValue: { color: colors.text, fontSize: typography.size.base, flexShrink: 1, textAlign: 'right' },
  strong: { fontWeight: '700', fontSize: typography.size.lg },
  danger: { color: colors.danger },
  text: { color: colors.text, fontSize: typography.size.base, lineHeight: 20 },
  comment: { gap: 2, paddingVertical: spacing.xs, borderBottomColor: colors.border, borderBottomWidth: StyleSheet.hairlineWidth },
  commentWho: { color: colors.textSecondary, fontSize: typography.size.xs },
  error: { color: colors.dangerSolid, fontSize: 14 },
  hint: { textAlign: 'center' },
  actions: { flexDirection: 'row', gap: spacing.sm },
});

import { useMemo, useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CommentsRow } from '@/components/CommentsPanel';
import { CountReviewCard } from '@/components/CountReviewCard';
import { ListPage } from '@/components/kit/ListPage';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { RecordTop } from '@/components/kit/RecordTop';
import { StepNotes } from '@/components/kit/StepNotes';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { Button, Muted, Screen } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useStep } from '@/hooks/use-step';
import { approveStocktake, cancelStocktake, postStockAdjustments, readStocktake, sendStocktakeBack, stockCountKeys, submitStocktake, useRefreshStocktakes, useStocktake } from '@/hooks/use-stock-count';
import { useWholeList } from '@/hooks/use-whole-list';
import type { OfferedAction } from '@/lib/kit/actions';
import { STOCK_COUNT_ACTIONS, type StockCountAction } from '@/lib/kit/actions/stock-count';
import { documentStatus } from '@/lib/kit/document-status';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import {
  askRestToZero, countingOrder, countProgress, countTitle, differingLines, inRecount, isCountable, isSentBack, isWaiting, missingReasonText, reasonsBody, reviewOrder, type Stocktake, type StocktakeItem, type VarianceReason,
} from '@/lib/stock-count';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

type Action = OfferedAction<Stocktake, StockCountAction>;
const idOf = ({ id }: StocktakeItem) => id;
/** A full count has thousands of lines. */
const DRAWN_SCREENS = 7;
/** What there is to say once nothing more is to be done. */
const OVER: Record<string, string> = {
  APPROVED: 'Approved. Someone with stock permissions needs to post the adjustments.',
  POSTED: 'Posted. Stock was adjusted by the differences. A mistake is corrected with a new count.',
  CANCELLED: 'Cancelled. Nothing was changed.',
};
/** The windows that ask why. */
const WINDOWS = {
  'send-back': { title: 'Send back for a recount?', text: 'The counter counts again. The figures given so far are kept in the count history.', hint: 'The counter reads it.', confirm: 'Send back' },
  cancel: { title: 'Cancel this count?', text: 'Nothing is posted and its products can be counted again.', hint: 'It stays with the count.', confirm: 'Cancel count' },
} as const;

/** Looking over a stock count: the counter sends it in, and the approver says why each line differs and posts it, or sends it back. */
export default function StockCountReviewScreen() {
  const { sessionId: id = '' } = useLocalSearchParams<{ sessionId: string }>();
  const me = useAuthStore((s) => s.user?.id);
  const isReadOnly = useReadOnlyPlan();
  const queryClient = useQueryClient();
  const query = useStocktake(id);
  const count = query.data;
  const refreshCounts = useRefreshStocktakes();
  const step = useStep<Stocktake>({ record: count, reread: () => rereadRecord(queryClient, stockCountKeys.detail(id), () => readStocktake(id)), onChanged: refreshCounts });
  const { main, rest } = useActions(STOCK_COUNT_ACTIONS, count);

  const items = useMemo(() => count?.items ?? [], [count]);
  const isOpen = count !== undefined && isCountable(count.status);
  const isApprover = count !== undefined && count.approvalAssigneeId === me;
  const isDeciding = isApprover && isWaiting(count.status);
  const rows = useMemo(() => (isOpen ? countingOrder(items) : reviewOrder(items)), [isOpen, items]);
  const list = useWholeList(query, rows, idOf);

  /** The approver's reason for each differing line. */
  const [reasons, setReasons] = useState<Record<string, VarianceReason | undefined>>({});
  const [asked, setAsked] = useState<(Action & { id: keyof typeof WINDOWS }) | null>(null);
  const isSending = step.busy !== null;
  const question = leaveQuestion({ isTyped: isDeciding && Object.keys(reasons).length > 0, stage: isSending ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  useLeaveGuard(question, () => askToLeave(question, () => undefined));

  async function onAction(action: Action, now: Stocktake): Promise<void> {
    const { id: what, step: rules } = action;
    if (!rules) return;
    step.clear();
    if (what === 'send-back' || what === 'cancel') return setAsked({ ...action, id: what });
    if (what === 'submit') {
      const { uncounted } = countProgress(now);
      const isToZero = uncounted > 0;
      await step.take(now, { id: what, rules: isToZero ? { ...rules, ask: () => askRestToZero(uncounted) } : rules, send: (headers) => submitStocktake(now.id, isToZero, headers) });
      return;
    }
    if (what === 'post') {
      await step.take(now, { id: what, rules, send: (headers) => postStockAdjustments(now.id, headers) });
      return;
    }
    const missing = missingReasonText(now.items, reasons);
    if (missing) return step.refuse(missing);
    const { end } = await step.take(now, { id: what, rules, send: (headers) => approveStocktake(now.id, reasonsBody(now.items, reasons), headers) });
    if (end === 'done') setReasons({});
  }

  function words(now: Stocktake): string | null {
    if (isReadOnly && !(now.status in OVER)) return READ_ONLY_MESSAGE;
    if (isOpen) return main ? 'The system quantity stays hidden until you submit, so the count is what is really on the shelf.' : isApprover ? 'You approve this count. The person counting submits it.' : 'Counting and submitting need stock permissions.';
    if (isDeciding) return differingLines(now.items).length > 0 ? 'Give a reason for each difference, then approve. Approving posts the adjustments and can’t be undone.' : 'Nothing differs. Approving posts the count.';
    if (isWaiting(now.status)) return 'Waiting for the approver. Stock is not changed until the count is approved.';
    return main ? null : (OVER[now.status] ?? null);
  }
  const hint = count ? words(count) : null;

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <RecordTop record={count ? { kind: 'stock-count', id, title: count.sessionNumber, what: 'this stock count' } : null} />
      <Screen
        footer={
          count && (main || hint || step.refusal || step.unknown || step.other) ? (
            <>
              <StepNotes step={step} />
              {hint ? <Muted>{hint}</Muted> : null}
              {main ? <Button label={main.label} icon={main.icon} onPress={() => void onAction(main, count)} loading={step.busy === main.id} disabled={isSending} /> : null}
            </>
          ) : null
        }
      >
        <ListPage
          list={list}
          about="this stock count"
          part=""
          windowSize={DRAWN_SCREENS}
          empty={{ icon: 'clipboard-outline', title: 'Nothing was counted', message: 'This count has no products.' }}
          header={
            count ? (
              <ReviewHead count={count} showsDifferences={!isOpen || isApprover}>
                {/* Beside the main one, and in reach also when the list is long. */}
                {rest.length > 0 || (isOpen && main) ? (
                  <Buttons>
                    {isOpen && main ? <Button label="Back to counting" variant="secondary" size="sm" fullWidth={false} onPress={() => router.dismissTo(`/stock-count/${id}` as Href)} disabled={isSending} /> : null}
                    {rest.map((action) => <Button key={action.id} label={action.label} icon={action.icon} variant="secondary" size="sm" fullWidth={false} onPress={() => void onAction(action, count)} disabled={isSending} />)}
                  </Buttons>
                ) : null}
                <CommentsRow key={id} record={{ kind: 'stock-count', id }} about={count.sessionNumber} />
              </ReviewHead>
            ) : undefined
          }
          renderItem={(item) => (
            <CountReviewCard
              item={item}
              showsSystem={!isOpen || isApprover}
              reason={reasons[item.id] ?? ''}
              onReason={isDeciding ? (reason) => setReasons((now) => ({ ...now, [item.id]: reason })) : undefined}
              disabled={isSending}
            />
          )}
        />
      </Screen>
      {asked && count ? (
        <StepSheet
          title={WINDOWS[asked.id].title}
          text={WINDOWS[asked.id].text}
          reason={{ hint: WINDOWS[asked.id].hint }}
          confirmLabel={WINDOWS[asked.id].confirm}
          isDanger={asked.tone === 'danger'}
          step={step}
          onConfirm={async (reason) => {
            const { step: rules, id: what } = asked;
            if (!rules) return { end: 'ignored' };
            return step.take(count, { id: what, rules, send: (headers) => (what === 'cancel' ? cancelStocktake : sendStocktakeBack)(count.id, reason, headers) });
          }}
          onClose={() => setAsked(null)}
        />
      ) : null}
    </PermissionGate>
  );
}

/** What was counted, how it stands, and what was said about it. */
function ReviewHead({ count, showsDifferences, children }: { count: Stocktake; showsDifferences: boolean; children: React.ReactNode }) {
  const { counted, total, uncounted } = countProgress(count);
  const differing = differingLines(count.items).length;
  return (
    <View style={styles.head}>
      <Words tone="strong">{`${count.sessionNumber} · ${countTitle(count)}`}</Words>
      <Statuses
        statuses={[
          documentStatus('stock-count', count.status),
          { label: `${counted}/${total} counted`, tone: uncounted > 0 ? 'warning' : 'success' },
          ...(showsDifferences ? [{ label: `${differing} difference${differing === 1 ? '' : 's'}`, tone: differing > 0 ? 'danger' as const : 'success' as const }] : []),
        ]}
      />
      {isSentBack(count.status) ? (
        <Section title="Recount required" warning>
          {count.rejectionReason ? <Words>{count.rejectionReason}</Words> : null}
          {inRecount(count.items) ? <Words tone="muted">Count again only the lines marked “To recount”, then submit.</Words> : null}
        </Section>
      ) : null}
      {count.cancelReason ? <Section title="Cancelled"><Words>{count.cancelReason}</Words></Section> : null}
      {children}
    </View>
  );
}

const styles = StyleSheet.create({ head: { gap: spacing.sm, marginBottom: spacing.sm } });

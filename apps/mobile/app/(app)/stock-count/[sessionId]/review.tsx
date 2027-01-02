import { useMemo, useState, type ReactNode } from 'react';
import { StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { CommentsRow } from '@/components/CommentsPanel';
import { CountNotes } from '@/components/CountNotes';
import { CountReviewCard } from '@/components/CountReviewCard';
import { FilterChips } from '@/components/FilterChips';
import { ListBar, ListPage } from '@/components/kit/ListPage';
import { Buttons, Section, Statuses, Words } from '@/components/kit/Parts';
import { RecordTop } from '@/components/kit/RecordTop';
import { StepNotes } from '@/components/kit/StepNotes';
import { StepSheet } from '@/components/kit/StepSheet';
import { PermissionGate } from '@/components/PermissionGate';
import { SelectField } from '@/components/SelectField';
import { Button, Muted, Screen } from '@/components/ui';
import { useActions } from '@/hooks/use-actions';
import { useCountNumbers } from '@/hooks/use-count-sheet';
import { askToLeave, useLeaveGuard } from '@/hooks/use-leave-guard';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { useStep } from '@/hooks/use-step';
import { approveStocktake, cancelStocktake, postStockAdjustments, readStocktake, sendLinesBack, sendStocktakeBack, stockCountKeys, submitStocktake, useRefreshStocktakes, useStocktake } from '@/hooks/use-stock-count';
import { useWholeList } from '@/hooks/use-whole-list';
import { laidOver, type CountEntry } from '@/lib/count-sheet';
import { describeError } from '@/lib/errors';
import { formatDate } from '@/lib/format';
import type { OfferedAction } from '@/lib/kit/actions';
import { STOCK_COUNT_ACTIONS, type StockCountAction } from '@/lib/kit/actions/stock-count';
import { documentStatus } from '@/lib/kit/document-status';
import { leaveQuestion } from '@/lib/kit/leave-rules';
import { rereadRecord } from '@/lib/kit/reread';
import { READ_ONLY_MESSAGE } from '@/lib/plan-wording';
import { sendBeforeSubmit } from '@/lib/send-counts';
import {
  askRestToZero, countingOrder, countProgress, countTitle, differingLines, inRecount, isCountable, isNotStarted, isSentBack, isWaiting, matchingLines, missingReasonText, nameIn, otherCounters, REASONS, reasonsBody, reviewOrder, toLookAt, varianceTotals, withReasonForRest,
  type Stocktake, type StocktakeItem, type VarianceReason,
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
  'send-lines-back': { title: '', text: 'Only these lines can be changed then. The figures so far are kept.', hint: 'The counter reads it.', confirm: 'Send back' },
  'send-back': { title: 'Send back for a recount?', text: 'The counter counts again. The figures given so far are kept in the count history.', hint: 'The counter reads it.', confirm: 'Send back' },
  cancel: { title: 'Cancel this count?', text: 'Nothing is posted and its products can be counted again.', hint: 'It stays with the count.', confirm: 'Cancel count' },
} as const;

/** Looking over a stock count: the counter sends it in, and the approver says why each line differs and posts it, or sends it or some of its lines back. */
export default function StockCountReviewScreen() {
  const { sessionId: id = '' } = useLocalSearchParams<{ sessionId: string }>();
  const me = useAuthStore((s) => s.user?.id);
  const isReadOnly = useReadOnlyPlan();
  const queryClient = useQueryClient();
  const query = useStocktake(id);
  const count = query.data;
  const { entry } = useCountNumbers(id);
  const refreshCounts = useRefreshStocktakes();
  const step = useStep<Stocktake>({ record: count, reread: () => rereadRecord(queryClient, stockCountKeys.detail(id), () => readStocktake(id)), onChanged: refreshCounts });
  const { main, rest } = useActions(STOCK_COUNT_ACTIONS, count);

  const isOpen = count !== undefined && isCountable(count.status);
  const isApprover = count !== undefined && count.approvalAssigneeId === me;
  const isDeciding = isApprover && isWaiting(count.status);
  // With what this phone has counted and the server does not have yet.
  const shown = useMemo(() => count && (isOpen ? laidOver(count, entry, me) : count), [count, isOpen, entry, me]);
  const items = useMemo(() => shown?.items ?? [], [shown]);
  const showsSystem = !isOpen || isApprover;
  const [search, setSearch] = useState('');
  const [isAll, setAll] = useState(false);
  const differing = useMemo(() => toLookAt(items), [items]);
  const rows = useMemo(() => {
    // With nothing that differs all of them are shown: the head of the list has more to say.
    const of = matchingLines(showsSystem && !isAll && differing.length > 0 ? differing : items, search);
    return isOpen ? countingOrder(of) : reviewOrder(of);
  }, [showsSystem, isAll, differing, items, search, isOpen]);
  const list = useWholeList(query, rows, idOf);

  /** The approver's reason for each differing line, and what they have written beside it. */
  const [reasons, setReasons] = useState<Record<string, VarianceReason | undefined>>({});
  const [notes, setNotes] = useState<Record<string, string>>({});
  /** The lines that are to be counted again. */
  const [ticked, setTicked] = useState<ReadonlySet<string>>(new Set());
  const toRecount = isDeciding ? items.filter((item) => ticked.has(item.id)).map(idOf) : [];
  const tick = (itemId: string) => setTicked((now) => (now.has(itemId) ? new Set([...now].filter((one) => one !== itemId)) : new Set([...now, itemId])));
  const [asked, setAsked] = useState<{ action: Action; window: keyof typeof WINDOWS } | null>(null);
  /** The numbers of this phone are on their way, before the count is submitted. */
  const [isGathering, setGathering] = useState(false);
  const isSending = step.busy !== null || isGathering;
  const question = leaveQuestion({ isTyped: isDeciding && (Object.keys(reasons).length > 0 || Object.values(notes).some((note) => note.trim() !== '')), stage: isSending ? 'sending' : 'open', keepsDraft: false, keepsSent: false });
  useLeaveGuard(question, () => askToLeave(question, () => undefined));

  /** The count as it stands once all of this phone is in it, or null where it cannot be submitted yet: what waits would go in as 0. */
  async function gathered(): Promise<Stocktake | null> {
    setGathering(true);
    try {
      const problem = await sendBeforeSubmit(id);
      const now = problem ? null : await rereadRecord(queryClient, stockCountKeys.detail(id), () => readStocktake(id));
      if (problem) step.refuse(problem);
      return now;
    } catch (error) {
      step.refuse(describeError(error).message);
      return null;
    } finally {
      setGathering(false);
    }
  }

  async function onAction(action: Action, now: Stocktake): Promise<void> {
    const { id: what, step: rules } = action;
    if (!rules) return;
    step.clear();
    if (what === 'send-back') return setAsked({ action, window: toRecount.length > 0 ? 'send-lines-back' : 'send-back' });
    if (what === 'cancel') return setAsked({ action, window: 'cancel' });
    if (what === 'submit') {
      const latest = await gathered();
      // Somebody else was faster: the page says how it stands.
      if (!latest || !isCountable(latest.status)) return;
      const { uncounted } = countProgress(latest);
      const isToZero = uncounted > 0;
      await step.take(latest, { id: what, rules: isToZero ? { ...rules, ask: () => askRestToZero(uncounted, otherCounters(latest, me)) } : rules, send: (headers) => submitStocktake(latest.id, isToZero, headers) });
      return;
    }
    if (what === 'post') {
      await step.take(now, { id: what, rules, send: (headers) => postStockAdjustments(now.id, headers) });
      return;
    }
    const missing = missingReasonText(now.items, reasons);
    if (missing) return step.refuse(missing);
    const { end } = await step.take(now, { id: what, rules, send: (headers) => approveStocktake(now.id, reasonsBody(now.items, reasons, notes), headers) });
    if (end !== 'done') return;
    setReasons({});
    setNotes({});
  }

  function words(now: Stocktake): string | null {
    if (isReadOnly && !(now.status in OVER)) return READ_ONLY_MESSAGE;
    if (isNotStarted(now.status)) return 'This count has not been started yet.';
    if (isOpen) return main ? 'The system quantity stays hidden until you submit, so the count is what is really on the shelf.' : isApprover ? 'You approve this count. The person counting submits it.' : 'Counting and submitting need stock permissions.';
    if (isDeciding) return differingLines(now.items).length > 0 ? 'Give a reason for each difference, then approve. Approving posts the adjustments and can’t be undone.' : 'Nothing differs. Approving posts the count.';
    if (isWaiting(now.status)) return 'Waiting for the approver. Stock is not changed until the count is approved.';
    return main ? null : (OVER[now.status] ?? null);
  }
  const hint = count ? words(count) : null;
  const sendBack = rest.find((action) => action.id === 'send-back');
  const beside = toRecount.length > 0 ? rest.filter((action) => action !== sendBack) : rest;
  const canCountOn = isOpen && (main !== null || isNotStarted(count.status));
  const lineWords = `${toRecount.length} line${toRecount.length === 1 ? '' : 's'}`;
  const asking = asked && { ...WINDOWS[asked.window], ...(asked.window === 'send-lines-back' ? { title: `Send ${lineWords} back to be counted again?` } : {}) };

  return (
    <PermissionGate permission={['shop:read', 'stock:read']}>
      <RecordTop record={count ? { kind: 'stock-count', id, title: count.sessionNumber, what: 'this stock count' } : null} />
      <Screen
        footer={
          count && (main || hint || step.refusal || step.unknown || step.other) ? (
            <>
              <StepNotes step={step} />
              {hint ? <Muted>{hint}</Muted> : null}
              {main ? <Button label={main.label} icon={main.icon} onPress={() => void onAction(main, count)} loading={step.busy === main.id || isGathering} disabled={isSending} /> : null}
            </>
          ) : null
        }
      >
        <ListPage
          list={list}
          about="this stock count"
          part={`${isAll}:${search}`}
          search={{ value: search, placeholder: 'Find a product in this count…', onSearch: setSearch }}
          isFiltered={search !== ''}
          onShowAll={() => setSearch('')}
          windowSize={DRAWN_SCREENS}
          empty={{ icon: 'clipboard-outline', title: 'Nothing was counted', message: 'This count has no products.' }}
          header={
            shown ? (
              <ReviewHead count={shown} entry={entry} showsDifferences={showsSystem}>
                {/* Beside the main one, and in reach also when the list is long. */}
                {beside.length > 0 || canCountOn ? (
                  <Buttons>
                    {canCountOn ? <Button label="Back to counting" variant="secondary" size="sm" fullWidth={false} onPress={() => router.dismissTo(`/stock-count/${id}` as Href)} disabled={isSending} /> : null}
                    {beside.map((action) => <Button key={action.id} label={action.label} icon={action.icon} variant="secondary" size="sm" fullWidth={false} onPress={() => void onAction(action, shown)} disabled={isSending} />)}
                  </Buttons>
                ) : null}
                {isDeciding && differingLines(items).length > 1 ? (
                  <SelectField label="Reason for every line without one" value="" placeholder="Choose…" options={[...REASONS]} onChange={(reason) => setReasons((now) => withReasonForRest(items, now, reason as VarianceReason))} disabled={isSending} />
                ) : null}
                <CommentsRow key={id} record={{ kind: 'stock-count', id }} about={shown.sessionNumber} />
              </ReviewHead>
            ) : undefined
          }
          renderItem={(item) => (
            <CountReviewCard
              item={item}
              showsSystem={showsSystem}
              by={item.countedById && item.countedById !== me && count ? nameIn(count, item.countedById) : undefined}
              deciding={isDeciding ? {
                reason: reasons[item.id] ?? '',
                onReason: (reason) => setReasons((now) => ({ ...now, [item.id]: reason })),
                note: notes[item.id] ?? '',
                onNote: (note) => setNotes((now) => ({ ...now, [item.id]: note })),
                isTicked: ticked.has(item.id),
                onTick: () => tick(item.id),
              } : undefined}
              disabled={isSending}
            />
          )}
          bar={toRecount.length > 0 && sendBack && count ? (
            <ListBar words={lineWords}>
              <Button label={`Recount ${lineWords}`} icon={sendBack.icon} variant="secondary" size="sm" fullWidth={false} onPress={() => void onAction(sendBack, count)} disabled={isSending} />
              <Button label="Untick" variant="ghost" size="sm" fullWidth={false} onPress={() => setTicked(new Set())} disabled={isSending} />
            </ListBar>
          ) : null}
        >
          {showsSystem && differing.length > 0 && differing.length < items.length ? (
            <FilterChips options={[{ value: 'differing', label: 'Differences only' }, { value: 'all', label: `All ${items.length} lines` }]} value={isAll ? 'all' : 'differing'} onChange={(value) => setAll(value === 'all')} />
          ) : null}
        </ListPage>
      </Screen>
      {asked && asking && count ? (
        <StepSheet
          title={asking.title}
          text={asking.text}
          reason={{ hint: asking.hint }}
          confirmLabel={asking.confirm}
          isDanger={asked.action.tone === 'danger'}
          step={step}
          onConfirm={async (reason) => {
            const { step: rules, id: what } = asked.action;
            if (!rules) return { end: 'ignored' };
            const lines = asked.window === 'send-lines-back' ? toRecount : [];
            return step.take(count, {
              id: what,
              rules,
              send: (headers): Promise<unknown> => (what === 'cancel' ? cancelStocktake(count.id, reason, headers) : lines.length > 0 ? sendLinesBack(count.id, lines, reason, headers) : sendStocktakeBack(count.id, reason, headers)),
              onDone: () => setTicked(new Set()),
            });
          }}
          onClose={() => setAsked(null)}
        />
      ) : null}
    </PermissionGate>
  );
}

/** What was counted, how it stands, and what was said about it. */
function ReviewHead({ count, entry, showsDifferences, children }: { count: Stocktake; entry: CountEntry | undefined; showsDifferences: boolean; children: ReactNode }) {
  const { counted, total, uncounted } = countProgress(count);
  const { matched, short, over } = varianceTotals(count.items);
  const counters = [...new Set((count.assignedCounterIds.length > 0 ? count.assignedCounterIds : [count.startedById]).flatMap((one) => nameIn(count, one) ?? []))].join(', ');
  return (
    <View style={styles.head}>
      <Words tone="strong">{`${count.sessionNumber} · ${countTitle(count)}`}</Words>
      <Statuses
        statuses={[
          documentStatus('stock-count', count.status),
          { label: `${counted}/${total} counted`, tone: uncounted > 0 ? 'warning' : 'success' },
          ...(showsDifferences ? [
            { label: `Matched ${matched}`, tone: 'success' as const },
            { label: `Short ${short}`, tone: short > 0 ? 'danger' as const : 'default' as const },
            { label: `Over ${over}`, tone: over > 0 ? 'danger' as const : 'default' as const },
          ] : []),
        ]}
      />
      {counters || count.scheduledDate || count.remarks ? <Muted>{[counters ? `Counted by ${counters}` : '', count.scheduledDate ? `Scheduled for ${formatDate(count.scheduledDate)}` : '', count.remarks ?? ''].filter(Boolean).join(' · ')}</Muted> : null}
      <CountNotes entry={entry} />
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

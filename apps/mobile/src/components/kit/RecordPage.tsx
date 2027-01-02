import { useState, type ReactNode } from 'react';
import { RefreshControl, ScrollView, StyleSheet, Text, useWindowDimensions, View } from 'react-native';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { useQueryClient } from '@tanstack/react-query';
import { RecordComments } from '@/components/CommentsPanel';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HandOver, type HandOverTo } from '@/components/kit/HandOver';
import { NotUpToDate, Statuses } from '@/components/kit/Parts';
import { RecordTop } from '@/components/kit/RecordTop';
import { Sheet } from '@/components/kit/Sheet';
import { StepNotes } from '@/components/kit/StepNotes';
import { Button, Muted, Screen } from '@/components/ui';
import { usePaper } from '@/hooks/use-paper';
import { usePulled } from '@/hooks/use-pulled';
import type { StepHandle } from '@/hooks/use-step';
import { describeError } from '@/lib/errors';
import type { Offered, OfferedAction } from '@/lib/kit/actions';
import type { RecordRef } from '@/lib/kit/record-kind';
import type { Status } from '@/lib/kit/status';
import { commentKeys } from '@/lib/query-keys';
import { colors, spacing, typography } from '@/theme';

/** With larger text than this the foot would take half of a small phone, so all but the main action goes behind one button. */
const LARGE_TEXT = 1.3;

/** What a page reads of its record, as React Query answers it. */
type Reading<T> = { data: T | undefined; error: unknown; isError: boolean; isRefetchError: boolean; dataUpdatedAt: number; refetch: () => Promise<unknown> };

type Props<T extends object, Id extends string> = {
  /** From React Query. What is on the page stays when a new reading fails. */
  query: Reading<T>;
  /** The record inside a sentence: "this sales order". */
  about: string;
  /** Which record it is (lib/kit/record-kind). The bar on top then has Ask AI about it, and its comments and files are the last card, where the kind has them. */
  record?: RecordRef;
  /** A button of the page itself in the bar on top, once the record is there: a `TopButton`. */
  top?: ReactNode;
  /** The top of the page: its number, how it stands, and below that who it is for and how much it is. */
  head: (record: T) => { title: string; statuses?: readonly Status[]; who?: string | null; amount?: string | null };
  /** From `useActions`. The main one stands at the thumb, the rest under "More actions". */
  actions?: Offered<T, Id>;
  onAction?: (action: OfferedAction<T, Id>, record: T) => void;
  /** From hooks/use-step: the button turns while its step is on its way, and what became of it stands over the buttons. */
  step?: StepHandle;
  /** An action that is on its way by other means than `step`, such as a save of its own. */
  busyAction?: Id | null;
  /** "Send or print", for the kinds that have a paper or go on WhatsApp. */
  handOver?: (record: T) => HandOverTo | null;
  /** Over the buttons: what has to be decided first, such as a save without an answer. */
  notes?: ReactNode;
  /** In place of a button that is not there: what to do instead. "Void its bill first." */
  instead?: string | null;
  /** What else is read anew when somebody pulls. */
  onPull?: () => Promise<unknown>;
  children: (record: T) => ReactNode;
};

/**
 * The page of a document: who and how much on top, then the cards of the page, and at the thumb the one thing that is to be
 * done next. The rules of the buttons stand in lib/kit/actions, and the words for its state in lib/kit/document-status.
 */
export function RecordPage<T extends object, Id extends string = never>({ query, about, record: which, top, head, actions, onAction, step, busyAction = null, handOver, notes, instead, onPull, children }: Props<T, Id>) {
  const insets = useSafeAreaInsets();
  const isLarge = useWindowDimensions().fontScale > LARGE_TEXT;
  const [open, setOpen] = useState<'more' | 'hand-over' | null>(null);
  /** Somebody writes a comment: the buttons of the page make room, and no tap meant for the keyboard posts a document. */
  const [isWriting, setWriting] = useState(false);
  const queryClient = useQueryClient();
  const readComments = () => (which ? queryClient.refetchQueries({ queryKey: commentKeys.of(which.kind, which.id), exact: true, type: 'active' }) : undefined);
  const { pulled, pull } = usePulled(() => Promise.all([query.refetch(), readComments(), onPull?.()]));
  const { data: record } = query;
  const to = record === undefined ? null : (handOver?.(record) ?? null);
  const pdf = usePaper(to?.paper ?? null);

  if (record === undefined) {
    const isGone = describeError(query.error).status === 404;
    return (
      <Screen footer={null}>
        <RecordTop />
        {query.isError ? (
          <ErrorState message={isGone ? `Could not find ${about}. It may have been deleted.` : `Could not load ${about}. ${describeError(query.error).message}`} onRetry={isGone ? undefined : () => void query.refetch()} />
        ) : <DetailSkeleton />}
      </Screen>
    );
  }

  const { title, statuses = [], who, amount } = head(record);
  const main = actions?.main ?? null;
  const rest = actions?.rest ?? [];
  const canHandOver = to !== null && (to.paper !== null || Boolean(to.whatsapp));
  const busy = step?.busy ?? busyAction;
  const isBusy = busy !== null;
  const run = (action: OfferedAction<T, Id>) => {
    setOpen(null);
    onAction?.(action, record);
  };

  // With large text "Send or print" goes into the window too, but for a page that has nothing else to do.
  const isTogether = isLarge && canHandOver && (main !== null || rest.length > 0);
  const handOverButton = <Button label="Send or print" icon="share-outline" variant="secondary" size={main && !isLarge ? 'sm' : 'md'} onPress={() => setOpen('hand-over')} disabled={isBusy} />;
  const beside = [
    canHandOver && !isTogether ? <View key="hand-over" style={styles.half}>{handOverButton}</View> : null,
    rest.length > 0 || isTogether ? (
      <View key="more" style={styles.half}>
        <Button label="More actions" icon="ellipsis-horizontal" variant="secondary" size={main && !isLarge ? 'sm' : 'md'} onPress={() => setOpen('more')} disabled={isBusy} loading={isBusy && busy !== main?.id} />
      </View>
    ) : null,
  ].filter((button) => button !== null);
  const hasNotes = Boolean(step?.refusal || step?.other || step?.unknown);
  const hasButtons = !isWriting && (main !== null || beside.length > 0 || Boolean(instead));
  const hasFoot = hasButtons || hasNotes || Boolean(notes);

  return (
    <Screen
      footer={
        hasFoot ? (
          <>
            {notes}
            {step ? <StepNotes step={step} /> : null}
            {instead && hasButtons ? <Muted>{instead}</Muted> : null}
            {main && hasButtons ? <Button label={main.label} icon={main.icon} onPress={() => run(main)} loading={busy === main.id} disabled={isBusy} /> : null}
            {beside.length > 0 && hasButtons ? <View style={styles.beside}>{beside}</View> : null}
          </>
        ) : null
      }
    >
      <RecordTop record={which ? { ...which, title, what: about } : null}>{top}</RecordTop>
      <ScrollView
        contentContainerStyle={{ gap: spacing.md, paddingBottom: (hasFoot ? 0 : insets.bottom) + spacing.xl }}
        keyboardShouldPersistTaps="handled"
        refreshControl={<RefreshControl refreshing={pulled} onRefresh={() => void pull()} tintColor={colors.primary} />}
      >
        <NotUpToDate query={query} />
        <View style={styles.head}>
          <Text style={styles.title} accessibilityRole="header">{title}</Text>
          <Statuses statuses={statuses} />
          {who ? <Text style={styles.who}>{who}</Text> : null}
          {amount ? <Text style={styles.amount}>{amount}</Text> : null}
        </View>
        {children(record)}
        {which ? <RecordComments record={which} onWriting={setWriting} isGoing={step?.isGoing ?? false} /> : null}
      </ScrollView>
      {open === 'more' ? (
        <Sheet title="More actions" subtitle={title} onClose={() => setOpen(null)} footer={<View style={styles.wide}><Button label="Close" variant="ghost" onPress={() => setOpen(null)} /></View>}>
          <View style={styles.actions}>
            {isTogether ? <Button label="Send or print" icon="share-outline" variant="secondary" onPress={() => setOpen('hand-over')} /> : null}
            {rest.map((action) => <Button key={action.id} label={action.label} icon={action.icon} variant={action.tone === 'danger' ? 'danger' : 'secondary'} onPress={() => run(action)} />)}
          </View>
        </Sheet>
      ) : null}
      {open === 'hand-over' && to ? <HandOver title={title} to={to} pdf={pdf} onClose={() => setOpen(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  head: { gap: spacing.xs },
  title: { fontSize: typography.size['2xl'], fontWeight: '700', color: colors.text },
  who: { fontSize: typography.size.md, color: colors.text },
  amount: { fontSize: typography.size.xl, fontWeight: '700', color: colors.text, fontVariant: ['tabular-nums'] },
  beside: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.sm },
  // Two of them stand beside each other, as far as their words allow.
  half: { flexGrow: 1, flexShrink: 1, flexBasis: 140 },
  actions: { gap: spacing.xs },
  wide: { flexGrow: 1, flexShrink: 1, flexBasis: '100%' },
});

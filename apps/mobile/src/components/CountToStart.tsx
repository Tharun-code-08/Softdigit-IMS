import { ScrollView, StyleSheet } from 'react-native';
import { router, type Href } from 'expo-router';
import { useQueryClient } from '@tanstack/react-query';
import { Buttons, Section, Words } from '@/components/kit/Parts';
import { StepNotes } from '@/components/kit/StepNotes';
import { Button, Muted } from '@/components/ui';
import { usePageEnd } from '@/hooks/use-page-end';
import { useStep } from '@/hooks/use-step';
import { readStocktake, startStocktake, stockCountKeys, takeOverProducts, useRefreshStocktakes } from '@/hooks/use-stock-count';
import { formatDate } from '@/lib/format';
import { startStep, takeOverStep } from '@/lib/kit/actions/stock-count';
import { rereadRecord } from '@/lib/kit/reread';
import { clashSummary, countTitle, isCountManager, nameIn, type Stocktake } from '@/lib/stock-count';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

/** A count that nobody has started yet. Starting takes its products, so that no other count counts them: which one has which is settled here, and not after 300 lines. */
export function CountToStart({ count, canCount, kept }: {
  count: Stocktake;
  /** Not for whoever approves it. */
  canCount: boolean;
  /** So many numbers were typed before, with an earlier version of the app. */
  kept: number;
}) {
  const { id, sessionNumber, clashes, lineCount, scheduledDate, remarks, assignedCounterIds } = count;
  const end = usePageEnd();
  const user = useAuthStore((s) => s.user);
  const queryClient = useQueryClient();
  const step = useStep<Stocktake>({ record: count, reread: () => rereadRecord(queryClient, stockCountKeys.detail(id), () => readStocktake(id)), onChanged: useRefreshStocktakes() });
  const toMove = isCountManager(user?.role ?? '') && hasPermission(user, 'shop:write') ? clashes.filter(({ counted }) => !counted).map(({ productId }) => productId) : [];
  const counters = assignedCounterIds.flatMap((one) => nameIn(count, one) ?? []).join(', ');
  const isSending = step.busy !== null;
  const start = () => void step.take(count, { id: 'start', rules: startStep(clashes.length), send: (headers) => startStocktake(id, clashes.length > 0, headers) });
  const move = () => void step.take(count, { id: 'take-over', rules: takeOverStep, send: (headers) => takeOverProducts(id, toMove, headers) });
  return (
    <ScrollView contentContainerStyle={[styles.page, { paddingBottom: end }]}>
      <Words tone="strong">{`${sessionNumber} · ${countTitle(count)}`}</Words>
      <Words>{`${lineCount} product${lineCount === 1 ? '' : 's'} to count.`}</Words>
      {counters ? <Muted>{`Counted by ${counters}`}</Muted> : null}
      {scheduledDate ? <Muted>{`Scheduled for ${formatDate(scheduledDate)}`}</Muted> : null}
      {remarks ? <Muted>{remarks}</Muted> : null}
      {kept > 0 ? <Words>{`${kept === 1 ? 'The number you typed is' : `The ${kept} numbers you typed are`} kept. You see ${kept === 1 ? 'it' : 'them'} again once the count is started.`}</Words> : null}
      {clashes.length > 0 ? (
        <Section title="Being counted elsewhere" warning>
          <Words>{`${clashes.length} product${clashes.length === 1 ? ' is' : 's are'} already being counted in ${[...new Set(clashes.map(({ sessionNumber: other }) => other))].join(', ')} (${clashSummary(clashes)}).`}</Words>
          {toMove.length > 0 ? (
            <Buttons>
              <Button label={`Move ${toMove.length} uncounted into this count`} variant="secondary" size="sm" fullWidth={false} onPress={move} loading={step.busy === 'take-over'} disabled={isSending} />
            </Buttons>
          ) : null}
        </Section>
      ) : null}
      <Muted>Send all waiting documents first, from every phone: goods that are not in the books yet show as too many.</Muted>
      <StepNotes step={step} />
      {canCount ? (
        <Button label={clashes.length > 0 ? 'Start without them' : 'Start counting'} onPress={start} loading={step.busy === 'start'} disabled={isSending} />
      ) : (
        <Muted>Waiting for the counter to start.</Muted>
      )}
      <Button label="Open review" variant="ghost" onPress={() => router.push(`/stock-count/${id}/review` as Href)} disabled={isSending} />
    </ScrollView>
  );
}

const styles = StyleSheet.create({ page: { gap: spacing.md, paddingBottom: spacing.xl } });

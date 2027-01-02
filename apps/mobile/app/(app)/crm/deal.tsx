import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Buttons, dial, Facts, Notice, Panel, Words } from '@/components/crm/bits';
import { CommentsPanel } from '@/components/crm/CommentsPanel';
import { DealSheet, moveDeal, StageSheet } from '@/components/crm/DealSheets';
import { HistoryPanel } from '@/components/crm/HistoryPanel';
import { TasksPanel } from '@/components/crm/Tasks';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StaleNotice } from '@/components/StaleNotice';
import { Badge, Button, EmptyState, Screen, Title } from '@/components/ui';
import { useCrmAccess, useCrmAction, useCrmSetup, useDeal } from '@/hooks/use-crm';
import { leadPage } from '@/lib/crm/crm-links';
import { dealHistory, roleText } from '@/lib/crm/history';
import type { DealDetail, Setup } from '@/lib/crm/types';
import { plainDayText, whenText } from '@/lib/crm/when';
import { canDial, money, stageName, stagesOf, stageTone } from '@/lib/crm/words';
import { describeError } from '@/lib/errors';
import { colors, spacing } from '@/theme';

/** One sale: what it is about, its stage, and what happened. An approval opens here too. */
export default function DealScreen() {
  const { id = '' } = useLocalSearchParams<{ id?: string }>();
  const deal = useDeal(id);
  const { doc } = useCrmSetup();
  const isGone = !id || (deal.isError && describeError(deal.error).status === 404);
  if (isGone) return <Screen><EmptyState icon="trending-up-outline" title="Deal not found" message="It is gone, or it belongs to somebody else now." actionLabel="See the deals" onAction={() => router.replace('/crm/deals' as Href)} /></Screen>;
  if (!deal.data) {
    return <Screen>{deal.isError ? <ErrorState message={describeError(deal.error, 'Could not load this deal.').message} onRetry={() => void deal.refetch()} /> : <DetailSkeleton />}</Screen>;
  }
  return <DealView key={id} deal={deal.data} doc={doc} query={deal} />;
}

function DealView({ deal, doc, query }: { deal: DealDetail; doc: Setup['document'] | undefined; query: Pick<ReturnType<typeof useDeal>, 'isError' | 'isRefetching' | 'refetch'> }) {
  const insets = useSafeAreaInsets();
  const access = useCrmAccess();
  const win = useCrmAction();
  const [window, setWindow] = useState<'stage' | 'lost' | 'change' | null>(null);
  const stages = stagesOf(doc, deal.pipelineKey).filter((one) => one.active);
  const [won, lost] = [stages.find((one) => one.kind === 'WON'), stages.find((one) => one.kind === 'LOST')];
  const open = deal.stageKind === 'OPEN';
  const reason = doc?.lostReasons.find((one) => one.key === deal.lostReason)?.name ?? deal.lostReason;
  const facts = ([
    ['Worth', money(deal.value)],
    ['Expected by', deal.expectedOn ? plainDayText(deal.expectedOn) : ''],
    ['Lost because', [reason, deal.lostNote].filter(Boolean).join(': ')],
    ['Next follow-up', deal.nextFollowUpAt ? whenText(deal.nextFollowUpAt) : ''],
    ['Person', deal.contact.name],
    ['Phone', deal.contact.phone],
    ['Company', deal.contact.organisation],
    ['Owner', deal.owner?.name ?? 'Nobody yet'],
    ['Shop', deal.shop.name],
  ] as const).flatMap(([label, value]) => (value ? [{ label, value }] : []));

  return (
    <Screen style={styles.screen} footer={access.write && doc ? (
      <>
        {/* What a stage still asks for, in the words of the server. */}
        {win.problem ? <Words tone="wrong">{win.problem}</Words> : null}
        <Buttons>
          {open && won ? <Button label={won.name} icon="checkmark" size="sm" fullWidth={false} loading={win.busy} onPress={() => void moveDeal(win, deal, { stageKey: won.key })} /> : null}
          {open && lost ? <Button label={lost.name} variant="secondary" size="sm" fullWidth={false} disabled={win.busy} onPress={() => { win.setProblem(null); setWindow('lost'); }} /> : null}
          <Button label="Move" icon="arrow-forward-circle-outline" variant="secondary" size="sm" fullWidth={false} disabled={win.busy} onPress={() => { win.setProblem(null); setWindow('stage'); }} />
        </Buttons>
      </>
    ) : undefined}>
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}>
        {query.isError ? <StaleNotice onRetry={() => void query.refetch()} /> : null}
        <View style={styles.head}>
          <View style={styles.name}><Title>{deal.title}</Title></View>
          <Badge label={stageName(doc, deal, deal.stageKey)} tone={stageTone(deal.stageKind)} />
        </View>
        {deal.approval ? (
          <Notice text={`Waiting for ${deal.approval.mine ? 'you' : deal.approval.approver} to approve the move to ${stageName(doc, deal, deal.approval.stageKey)}.`}>
            {deal.approval.mine ? <Button label="Open approvals" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push('/approvals' as Href)} /> : null}
          </Notice>
        ) : null}
        <Panel title="The deal" action={access.write ? <Button label="Change" variant="ghost" size="sm" fullWidth={false} onPress={() => setWindow('change')} /> : undefined}>
          <Facts rows={facts} />
          <Buttons>
            {deal.leadId ? <Button label="Open the lead" variant="secondary" size="sm" fullWidth={false} onPress={() => router.push(leadPage(deal.leadId!) as Href)} /> : null}
            {canDial(deal.contact.phone) ? <Button label="Call" icon="call-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`Call ${deal.contact.name}`} onPress={() => dial(deal.contact.phone!)} /> : null}
          </Buttons>
        </Panel>
        {deal.items.length > 0 ? (
          <Panel title="Products">
            {deal.items.map((one) => (
              <View key={one.id}>
                <Words tone="strong">{one.name}</Words>
                <Words tone="muted">{[`${Number(one.quantity)}${one.price === null ? '' : ` × ${money(one.price)}`}`, one.stock === null ? '' : `${Number(one.stock)} in stock`].filter(Boolean).join(' · ')}</Words>
              </View>
            ))}
          </Panel>
        ) : null}
        {deal.people.length > 0 ? <Panel title="Who has a say"><Facts rows={deal.people.map((one) => ({ label: one.name, value: [roleText(one.role), one.phone].filter(Boolean).join(', ') }))} /></Panel> : null}
        <TasksPanel of={{ dealId: deal.id }} shopId={deal.shop.id} />
        {doc?.features.comments ? <CommentsPanel kind="deals" id={deal.id} /> : null}
        <HistoryPanel items={dealHistory(deal.events, deal, doc)} />
      </ScrollView>
      {window === 'stage' ? <StageSheet deal={deal} doc={doc} onClose={() => setWindow(null)} /> : null}
      {window === 'lost' && lost ? <StageSheet deal={deal} doc={doc} to={lost.key} onClose={() => setWindow(null)} /> : null}
      {window === 'change' ? <DealSheet deal={deal} onClose={() => setWindow(null)} /> : null}
    </Screen>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: 0 },
  content: { gap: spacing.sm, paddingTop: spacing.base },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  name: { flex: 1 },
});

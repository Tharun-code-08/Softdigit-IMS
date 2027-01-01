import { useState } from 'react';
import { RefreshControl, ScrollView, StyleSheet, View } from 'react-native';
import { router, useLocalSearchParams, type Href } from 'expo-router';
import { useSafeAreaInsets } from 'react-native-safe-area-context';
import { Buttons, dial, Facts, Notice, Panel, Words } from '@/components/crm/bits';
import { CommentsPanel } from '@/components/crm/CommentsPanel';
import { ConvertSheet } from '@/components/crm/ConvertSheet';
import { HistoryPanel } from '@/components/crm/HistoryPanel';
import { LeadDeals } from '@/components/crm/LeadDeals';
import { CallSheet, FollowUpSheet, NoteSheet, StatusSheet } from '@/components/crm/LeadSheets';
import { TasksPanel } from '@/components/crm/Tasks';
import { UnsentNotice } from '@/components/crm/UnsentNotice';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import { Badge, Button, EmptyState, Muted, Screen, Title } from '@/components/ui';
import { useCrmAccess, useCrmAction, useCrmSetup, useLead, useListedLead } from '@/hooks/use-crm';
import { useTakeStep } from '@/hooks/use-crm-steps';
import { leadPage } from '@/lib/crm/crm-links';
import { historyOf, nextFollowUp } from '@/lib/crm/history';
import { isGivenAway, type GivenAway, type Lead, type LeadDetail, type Setup } from '@/lib/crm/types';
import { isOverdue, whenText } from '@/lib/crm/when';
import { canDial, companyLine, isOpen, leadFacts, statusName, statusTone } from '@/lib/crm/words';
import { describeError } from '@/lib/errors';
import { colors, spacing } from '@/theme';

/** One lead: who it is, what comes next, what they need and everything that happened. */
export default function LeadScreen() {
  const { id = '', call } = useLocalSearchParams<{ id?: string; call?: string }>();
  return <LeadPage key={id} id={id} asksAboutCall={call === '1'} />;
}

type Window = 'call' | 'note' | 'follow-up' | 'move' | 'status' | 'convert' | null;

/**
 * The windows that also work without a connection (a call, a note, a follow-up) stand here and not in the view below: what
 * is typed in one stays when the rest of the lead arrives meanwhile.
 */
function LeadPage({ id, asksAboutCall }: { id: string; asksAboutCall: boolean }) {
  const access = useCrmAccess();
  const query = useLead(id);
  const listed = useListedLead(id);
  const { doc } = useCrmSetup();
  const [window, setWindow] = useState<Window>(asksAboutCall && access.write ? 'call' : null);
  const close = () => setWindow(null);
  const lead = query.data ?? listed;
  // Also when an older answer is still here: the lead was given to somebody else.
  const isGone = !id || (query.isError && describeError(query.error).status === 404);
  if (isGone) return <Screen><EmptyState icon="person-remove-outline" title="Lead not found" message="It is gone, or it belongs to somebody else now." actionLabel="See your leads" onAction={() => router.replace('/crm/leads' as Href)} /></Screen>;
  if (!lead) return <Screen>{query.isError ? <ErrorState message={describeError(query.error, 'Could not load this lead.').message} onRetry={() => void query.refetch()} /> : <DetailSkeleton />}</Screen>;

  // The question is there first, so that it waits when the person comes back from the dialler.
  const call = () => {
    if (!canDial(lead.phone)) return;
    if (access.write) setWindow('call');
    dial(lead.phone);
  };
  const next = query.data ? nextFollowUp(query.data.timeline) : null;
  return (
    <Screen style={styles.screen} resetKey={window} footer={
      access.write ? (
        <Buttons>
          {canDial(lead.phone) ? <Button label="Call" icon="call" size="sm" fullWidth={false} accessibilityLabel={`Call ${lead.name}`} onPress={call} /> : <Button label="Record a call" icon="call-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setWindow('call')} />}
          <Button label="Note" icon="create-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setWindow('note')} />
          {lead.statusKind !== 'CLOSED' ? <Button label="Follow-up" icon="calendar-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => setWindow('follow-up')} /> : null}
        </Buttons>
      ) : canDial(lead.phone) ? <Button label="Call" icon="call" onPress={call} /> : undefined
    }>
      {query.data ? <LeadView lead={query.data} doc={doc} next={next} query={query} onOpen={setWindow} /> : <ListedView lead={lead} doc={doc} problem={query.isError ? describeError(query.error).message : null} onRetry={() => void query.refetch()} />}

      {window === 'call' ? <CallSheet lead={lead} onClose={close} /> : null}
      {window === 'note' ? <NoteSheet lead={lead} onClose={close} /> : null}
      {window === 'follow-up' ? <FollowUpSheet lead={lead} onClose={close} /> : null}
      {window === 'move' && next ? <FollowUpSheet lead={lead} moving={next} onClose={close} /> : null}
      {window === 'status' && query.data ? <StatusSheet lead={query.data} doc={doc} onClose={close} /> : null}
      {window === 'convert' && query.data ? <ConvertSheet lead={query.data} askGstin={doc?.conversion.askGstin === true} onClose={close} /> : null}
    </Screen>
  );
}

type Doc = Setup['document'] | undefined;

function LeadHead({ lead, doc }: { lead: Lead; doc: Doc }) {
  return (
    <>
      <View style={styles.head}>
        <View style={styles.name}><Title>{lead.name}</Title></View>
        <Badge label={statusName(doc, lead.statusKey)} tone={statusTone(lead.statusKind)} />
      </View>
      {companyLine(lead) ? <Words tone="muted">{companyLine(lead)}</Words> : null}
      {lead.phone ? <Words>{lead.phone}</Words> : null}
      {lead.labels?.length ? <View style={styles.labels}>{lead.labels.map((label) => <Badge key={label} label={label} />)}</View> : null}
      <UnsentNotice leadId={lead.id} />
    </>
  );
}

/** What a list knew of it, until the rest is here. */
function ListedView({ lead, doc, problem, onRetry }: { lead: Lead; doc: Doc; problem: string | null; onRetry: () => void }) {
  return (
    <ScrollView contentContainerStyle={styles.content}>
      <LeadHead lead={lead} doc={doc} />
      {lead.need ? <Panel title="What they need"><Words>{lead.need}</Words></Panel> : null}
      {problem ? <StaleNotice message={`The rest of this lead is not here. ${problem}`} onRetry={onRetry} /> : <Muted>Loading the rest…</Muted>}
    </ScrollView>
  );
}

function LeadView({ lead, doc, next, query, onOpen }: { lead: LeadDetail; doc: Doc; next: ReturnType<typeof nextFollowUp>; query: Pick<ReturnType<typeof useLead>, 'isError' | 'isRefetching' | 'refetch'>; onOpen: (window: Window) => void }) {
  const insets = useSafeAreaInsets();
  const access = useCrmAccess();
  const mayConvert = access.convert && lead.statusKind !== 'CONVERTED' && lead.shop !== null;
  return (
      <ScrollView contentContainerStyle={[styles.content, { paddingBottom: insets.bottom + spacing.xl }]} keyboardShouldPersistTaps="handled" refreshControl={<RefreshControl refreshing={query.isRefetching} onRefresh={() => void query.refetch()} tintColor={colors.primary} />}>
        {query.isError ? <StaleNotice onRetry={() => void query.refetch()} /> : null}
        <LeadHead lead={lead} doc={doc} />
        <NextFollowUp lead={lead} next={next} mayWrite={access.write} onMove={() => onOpen('move')} />
        <Owner lead={lead} />

        {lead.need ? <Panel title="What they need"><Words>{lead.need}</Words></Panel> : null}
        <Panel title="Details"><Facts rows={leadFacts(lead, doc)} /></Panel>
        {access.write || mayConvert ? (
          <Buttons>
            {access.write && lead.statusKind !== 'CONVERTED' ? <Button label={isOpen(lead.statusKind) ? 'Change status' : 'Open again'} variant="secondary" size="sm" fullWidth={false} onPress={() => onOpen('status')} /> : null}
            {mayConvert ? <Button label="Make a customer" icon="checkmark-circle-outline" variant="secondary" size="sm" fullWidth={false} onPress={() => onOpen('convert')} /> : null}
          </Buttons>
        ) : null}

        <LeadDeals lead={lead} doc={doc} />
        <TasksPanel of={{ leadId: lead.id }} shopId={lead.shop?.id} />
        {lead.otherLeads.length > 0 ? (
          <Panel title="Other enquiries of this person">
            {lead.otherLeads.map((one) => <Button key={one.id} label={`${one.need || 'Enquiry'} (${statusName(doc, one.statusKey)})`} variant="ghost" size="sm" onPress={() => router.push(leadPage(one.id) as Href)} />)}
          </Panel>
        ) : null}
        {doc?.features.comments ? <CommentsPanel kind="leads" id={lead.id} /> : null}
        <HistoryPanel items={historyOf(lead.timeline, doc)} />
      </ScrollView>
  );
}

/** What comes next, done or moved from here. */
function NextFollowUp({ lead, next, mayWrite, onMove }: { lead: LeadDetail; next: ReturnType<typeof nextFollowUp>; mayWrite: boolean; onMove: () => void }) {
  const step = useTakeStep();
  if (!next) return null;
  const late = isOverdue(next.dueAt);
  const done = () => step.take({ kind: 'follow-up-change', about: lead.name, leadId: lead.id, method: 'patch', path: `/crm/follow-ups/${next.id}`, body: { done: true } }, { saved: 'Follow-up done' });
  return (
    <Notice tone={late ? 'warning' : 'info'} title={`${late ? 'Late: follow up' : 'Follow up'} ${whenText(next.dueAt)}`} text={[next.body, step.problem].filter(Boolean).join('\n') || undefined}>
      {mayWrite ? (
        <>
          <Button label="Done" variant="secondary" size="sm" fullWidth={false} loading={step.busy} onPress={() => void done()} />
          <Button label="Move" variant="secondary" size="sm" fullWidth={false} disabled={step.busy} onPress={onMove} />
        </>
      ) : null}
    </Notice>
  );
}

/** Who works on it. Anybody of the shop takes one that is free; a manager gives it to others on the website. */
function Owner({ lead }: { lead: LeadDetail }) {
  const access = useCrmAccess();
  const action = useCrmAction();
  const take = () => action.run<LeadDetail | GivenAway>({ path: `/crm/leads/${lead.id}/owner`, body: { ownerId: access.userId } }, { onDone: (answer) => showToast(isGivenAway(answer) ? 'Somebody else has this lead now' : 'This lead is yours now') });
  if (lead.owner) return <Muted>{`${lead.owner.id === access.userId ? 'Your lead' : `${lead.owner.name} works on it`}`}</Muted>;
  return (
    <Notice tone="info" title="Nobody works on this lead yet" text={lead.shop ? (action.problem ?? undefined) : 'It waits for a shop. A manager gives it one on the website.'}>
      {access.write && lead.shop ? <Button label="Take it" size="sm" fullWidth={false} loading={action.busy} onPress={() => void take()} /> : null}
    </Notice>
  );
}

const styles = StyleSheet.create({
  screen: { paddingTop: 0 },
  content: { gap: spacing.sm, paddingTop: spacing.base },
  head: { flexDirection: 'row', alignItems: 'flex-start', gap: spacing.sm },
  name: { flex: 1 },
  labels: { flexDirection: 'row', flexWrap: 'wrap', gap: spacing.xs },
});

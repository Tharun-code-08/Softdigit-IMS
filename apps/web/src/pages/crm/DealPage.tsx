import { lazy, Suspense, useState } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { Card } from '@/components/ui/card';
import { EmptyState, PageHeader, QueryErrorLine, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Dialog, DialogContent, DialogDescription, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Leads } from '@/components/ui/icons';
import { useCrmAccess } from '@/features/crm/access';
import { Due, Facts, Panel } from '@/features/crm/components/bits';
import { moreFacts } from '@/features/crm/components/MoreFields';
import { DealForm, type DealValues } from '@/features/crm/deals/DealForm';
import { money } from '@/features/crm/deals/DealList';
import { DEAL_ROLE, DealPeople } from '@/features/crm/deals/DealPeople';
import { DealQuotations } from '@/features/crm/deals/DealQuotations';
import { TasksCard } from '@/features/crm/tasks/Tasks';
import { StageSelect, stageName, stagesOf, useStageMove } from '@/features/crm/deals/StageMove';
import { isGivenAway, isNotFound, useChangeDeal, useDeal, useGiveDeal, useSetup, useShopPeople } from '@/features/crm/hooks';
import type { DealDetail, DealEvent, DealItem, DealScore, Setup } from '@/features/crm/types';
import { plainDayText, whenText } from '@/features/crm/when';
import { DeleteDeal } from '@/features/crm/many/DeleteOne';
import { MergeDeal } from '@/features/crm/many/Merge';
import { MEETING_NEWS, QUOTED, valueText } from '@/features/crm/history';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { getApiErrorMessage } from '@/lib/api-error';

// Fetched only where meetings are on.
const MeetingsCard = lazy(() => import('@/features/crm/meetings/Meetings').then((one) => ({ default: one.MeetingsCard })));

export function DealPage() {
  const { id = '' } = useParams();
  const deal = useDeal(id);
  const setup = useSetup();
  useDocumentTitleOverride(deal.data?.title);
  // Also when an older answer is still here: the deal was given to somebody else.
  const gone = deal.isError && isNotFound(deal.error);
  return (
    <AppLayout>
      {gone ? (
        <EmptyState icon={Leads} title="Deal not found" description="It is gone, or it belongs to somebody else now." action={<Button asChild variant="outline"><Link to="/crm/deals">Back to the deals</Link></Button>} />
      ) : (
        <QueryState query={deal} what="deal" rows={8} cols={2} isEmpty={() => false}>{(data) => <DealView key={data.id} deal={data} setup={setup.data} />}</QueryState>
      )}
    </AppLayout>
  );
}

function DealView({ deal, setup }: { deal: DealDetail; setup: Setup | undefined }) {
  const access = useCrmAccess();
  const move = useStageMove(setup);
  const navigate = useNavigate();
  const [changing, setChanging] = useState(false);
  const who = deal.contact.organisation ?? deal.contact.name;
  const reason = setup?.document.lostReasons.find((one) => one.key === deal.lostReason)?.name ?? deal.lostReason;
  const nameOf = (key: string | null) => stagesOf(setup, deal.pipelineKey).find((one) => one.key === key)?.name ?? key ?? '';
  // The last move, when nobody made it: an order did, and it can be taken back.
  const last = [...deal.events].reverse().find((event) => event.type === 'STAGE');
  const byOrder = deal.stageKind === 'WON' && last?.data.automatic && last.fromStageKey ? last : null;

  return (
    <>
      <PageHeader title={deal.title} description={who} breadcrumbs={[{ label: 'CRM', href: '/crm/my-day' }, { label: 'Deals', href: '/crm/deals' }, { label: deal.title }]}>
        {access.write ? <StageSelect deal={deal} setup={setup} label="Stage" disabled={move.moving} onMove={move.moveTo} className="w-44" /> : null}
        {access.write ? <Button variant="outline" onClick={() => setChanging(true)}>Change the deal</Button> : null}
        {access.manage && deal.stageKind === 'OPEN' ? <MergeDeal deal={deal} /> : null}
        {access.manage && deal.stageKind !== 'WON' ? <DeleteDeal id={deal.id} title={deal.title} onDeleted={() => navigate('/crm/deals')} /> : null}
      </PageHeader>

      {deal.approval ? (
        <p role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted px-4 py-3 text-sm">
          Waiting for {deal.approval.mine ? 'you' : deal.approval.approver} to approve the move to {nameOf(deal.approval.stageKey)}.{deal.approval.then?.length ? ` Then ${deal.approval.then.join(', ')} is asked.` : ''}
          {deal.approval.mine ? <Button asChild size="sm" variant="outline" className="ml-auto"><Link to="/approvals">Open Approvals</Link></Button> : null}
        </p>
      ) : null}
      {byOrder ? (
        <p role="status" className="mb-4 flex flex-wrap items-center gap-x-3 gap-y-1 rounded-lg border border-border bg-muted px-4 py-3 text-sm">
          Order {byOrder.data.order} moved this deal to {byOrder.stageName}.
          {byOrder.data.missing ? ` It was not stopped for ${byOrder.data.missing}.` : ''}
          {access.write ? <Button type="button" size="sm" variant="outline" className="ml-auto" disabled={move.moving} onClick={() => move.moveTo(deal, byOrder.fromStageKey!)}>Undo</Button> : null}
        </p>
      ) : null}

      <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
        <div className="min-w-0 space-y-4">
          <Panel title="The deal" action={deal.leadId ? <Button asChild size="sm" variant="ghost"><Link to={`/crm/leads/${deal.leadId}`}>Open the lead</Link></Button> : undefined}>
            <div className="space-y-3">
              <Facts rows={[
                { label: 'Stage', value: stageName(setup, deal) },
                { label: 'Lost because', value: reason ? [reason, deal.lostNote].filter(Boolean).join(': ') : '' },
                { label: 'Worth', value: money(deal.value), missing: 'not said' },
                { label: 'Expected by', value: deal.expectedOn ? plainDayText(deal.expectedOn) : '', missing: 'not said' },
                { label: 'Next follow-up', value: deal.nextFollowUpAt ? <Due at={deal.nextFollowUpAt} /> : '' },
                { label: 'Person', value: <><Link to={`/crm/people/${deal.contact.id}`} className="text-primary hover:underline">{deal.contact.name}</Link>{deal.contact.phone ? `, ${deal.contact.phone}` : ''}</> },
                { label: 'Company', value: deal.contact.organisation },
                { label: 'Shop', value: deal.shop.name },
                ...moreFacts(setup?.document, 'deal', deal.answers),
              ]} />
              <DealOwner deal={deal} />
            </div>
          </Panel>
          <Panel title="Products">
            {deal.items.length === 0 ? <p className="text-sm text-muted-foreground">No products on this deal yet.</p> : (
              <ul className="divide-y divide-border text-sm">
                {deal.items.map((one) => (
                  <li key={one.id} className="flex flex-wrap items-center gap-x-3 py-2 first:pt-0 last:pb-0">
                    <span className="font-medium">{one.name}</span>
                    <span className="text-muted-foreground">{Number(one.quantity)}{one.price === null ? '' : ` × ${money(one.price)}`}{below(one)}</span>
                    {one.stock === null || one.stock === undefined ? null : <span className={Number(one.stock) < Number(one.quantity) ? 'text-destructive' : 'text-muted-foreground'}>{Number(one.stock)} in stock</span>}
                    <span className="ml-auto tabular-nums">{one.price === null ? '' : money(String(Number(one.price) * Number(one.quantity)))}</span>
                  </li>
                ))}
              </ul>
            )}
          </Panel>
          <DealQuotations deal={deal} setup={setup} />
          {setup?.document.features.meetings ? <Suspense fallback={null}><MeetingsCard of={{ dealId: deal.id }} shopId={deal.shop.id} /></Suspense> : null}
          <TasksCard of={{ dealId: deal.id }} shopId={deal.shop.id} />
        </div>
        <div className="min-w-0 space-y-4">
          {deal.score ? <ScorePanel score={deal.score} /> : null}
          <DealPeople deal={deal} mayWrite={access.write} />
          {setup?.document.features.comments ? <Card className="min-w-0 p-4"><CommentsPanel kind="crm/deals" recordId={deal.id} /></Card> : null}
          <Panel title="What happened">
            <ol className="space-y-3 text-sm">
              {[...deal.events].reverse().map((event) => (
                <li key={event.id}>
                  <p>{said(event, deal, setup)}</p>
                  {event.data.changes?.length ? <p className="whitespace-pre-line text-muted-foreground wrap-anywhere">{event.data.changes.map((one) => `${valueText(one.from, TYPE[one.field])} → ${valueText(one.to, TYPE[one.field])}`).join('\n')}</p> : null}
                  <p className="text-xs text-muted-foreground">{whenText(event.createdAt)}</p>
                </li>
              ))}
            </ol>
          </Panel>
        </div>
      </div>

      <Dialog open={changing} onOpenChange={setChanging}>
        <DialogContent className="max-w-2xl">
          <DialogHeader>
            <DialogTitle>Change the deal</DialogTitle>
            <DialogDescription>For {who}.</DialogDescription>
          </DialogHeader>
          {changing ? <ChangeDeal deal={deal} setup={setup} onClose={() => setChanging(false)} /> : null}
        </DialogContent>
      </Dialog>
      {move.dialog}
    </>
  );
}

const TYPE: Record<string, string> = { value: 'money', expectedOn: 'date' };

/** How far the price is below the price list. */
function below({ price, listPrice }: DealItem): string {
  const off = price === null || !Number(listPrice) ? 0 : Math.round((1 - Number(price) / Number(listPrice)) * 1000) / 10;
  return off > 0 ? `, ${off}% below the price list` : '';
}

/** How the deal looks, by rules anybody can follow. It changes nothing. */
function ScorePanel({ score: { score, reasons } }: { score: DealScore }) {
  return (
    <Panel title="Deal score">
      <div className="space-y-3 text-sm">
        <p><span className="text-lg font-semibold tabular-nums">{score}</span> <span className="text-muted-foreground">of 100</span></p>
        <ul className="space-y-1">{reasons.map((one) => <li key={one.text} className="flex gap-2"><span aria-hidden="true" className={one.good ? 'text-muted-foreground' : 'text-destructive'}>{one.good ? '+' : '−'}</span>{one.text}</li>)}</ul>
        <p className="text-xs text-muted-foreground">Worked out from the stage, the dates and what was done. Not by AI.</p>
      </div>
    </Panel>
  );
}

const WORDS: Record<string, string> = { title: 'the name', expectedOn: 'the expected date', value: 'the worth', items: 'the products' };

function said(event: DealEvent, deal: DealDetail, setup: Setup | undefined): string {
  const actor = event.actor ?? 'Somebody';
  if (event.type === 'CREATED') return `${actor} made this deal in ${event.stageName}`;
  if (event.type === 'QUOTATION') return quoted(event, actor);
  if (event.type === 'DELETED') return `${actor} moved it to the Bin`;
  if (event.type === 'RESTORED') return event.data.why ? `It came back from the Bin: ${event.data.why}` : `${actor} restored it from the Bin`;
  if (event.type === 'MEETING') return [`${MEETING_NEWS[event.data.what ?? ''] ?? 'Meeting'}: ${event.data.title ?? ''}${event.data.at ? `, ${whenText(event.data.at)}` : ''}`, event.data.outcome].filter(Boolean).join('. ');
  if (event.type === 'DEALS_MERGED') return `${actor} merged the deal ${event.data.from ?? ''} into this one`;
  if (event.type === 'MERGED') return event.data.back ? `The stages were taken apart again: it is back in ${event.data.to}` : `${event.data.from} became part of ${event.data.to}, and the deal with it`;
  if (event.type === 'APPROVAL') {
    if (event.data.state === 'agreed') return `${actor} approved the move to ${event.data.to}. Now ${event.data.approver} is asked`;
    if (event.data.state === 'dropped') return `The approval was taken back: ${event.data.reason}`;
    return event.data.state === 'asked'
      ? `${actor} asked ${event.data.approver} to approve moving it to ${event.data.to}${event.data.then ? `, and then ${event.data.then}` : ''}`
      : `${actor} did not approve the move${event.data.reason ? `: ${event.data.reason}` : ''}`;
  }
  if (event.type === 'STAGE') {
    if (event.data.automatic) return `It moved to ${event.stageName}, because order ${event.data.order} was made${event.data.missing ? `, without ${event.data.missing}` : ''}`;
    if (event.data.approved) return `${actor} approved the move to ${event.stageName}`;
    const from = stagesOf(setup, deal.pipelineKey).find((one) => one.key === event.fromStageKey)?.name ?? event.fromStageKey;
    return `${actor} moved it from ${from} to ${event.stageName}`;
  }
  if (event.data.owner !== undefined) return `${event.data.owner ? `${actor} gave it to ${event.data.owner}` : `${actor} left it with nobody`}${event.data.ownerFrom ? `. Before: ${event.data.ownerFrom}` : ''}`;
  if (event.data.person) return event.data.role ? `${actor} noted for ${event.data.person}: ${DEAL_ROLE[event.data.role].toLowerCase()}` : `${actor} took ${event.data.person} off the deal`;
  return `${actor} changed ${(event.data.fields ?? '').split(', ').map((field) => WORDS[field] ?? setup?.document.moreFields.deal.find((one) => one.key === field)?.label ?? field).join(', ')}`;
}

function quoted(event: DealEvent, actor: string): string {
  const { state = '', number = '', total } = event.data;
  if (state === 'MADE') return `${actor} made quotation ${number}${total ? ` for ${money(total)}` : ''}`;
  return QUOTED[state]?.(number) ?? `Quotation ${number} changed`;
}

function ChangeDeal({ deal, setup, onClose }: { deal: DealDetail; setup: Setup | undefined; onClose: () => void }) {
  const change = useChangeDeal(deal.id);
  const [was] = useState<DealValues>(() => ({ title: deal.title, expectedOn: deal.expectedOn ?? '', value: deal.value === null ? '' : String(Number(deal.value)), items: deal.items, answers: deal.answers }));
  return (
    <DealForm shopId={deal.shop.id} contactId={deal.contact.id} setup={setup?.document} was={was} start={was} saving={change.isPending} onCancel={onClose}
      onSave={(changes, failed) => {
        if (Object.keys(changes).length === 0) return onClose();
        change.mutate(changes, {
          onSuccess: () => { toast.success('Deal saved'); onClose(); },
          onError: (error) => failed(getApiErrorMessage(error, 'Could not save the deal')),
        });
      }} />
  );
}

/** Who works the deal: taken while it is free, given to others by a manager. The server has the last word. */
function DealOwner({ deal }: { deal: DealDetail }) {
  const access = useCrmAccess();
  const navigate = useNavigate();
  const give = useGiveDeal();
  const [choosing, setChoosing] = useState(false);
  const people = useShopPeople([deal.shop.id], choosing);
  const giveTo = (ownerId: string | null) =>
    give.mutate({ id: deal.id, ownerId }, {
      onSuccess: (answer) => {
        setChoosing(false);
        if (isGivenAway(answer)) {
          toast.success('The deal was given away. You no longer see it.');
          navigate('/crm/deals');
        } else toast.success(answer.owner ? `${answer.owner.id === access.userId ? 'You have' : `${answer.owner.name} has`} this deal now` : 'The deal is unassigned now');
      },
      onError: (error) => toast.error(getApiErrorMessage(error, 'Could not give the deal')),
    });
  return (
    <div className="space-y-2 text-sm">
      <div className="flex flex-wrap items-center gap-x-3 gap-y-1">
        <span><span className="text-muted-foreground">Owner: </span>{deal.owner?.name ?? 'Unassigned'}</span>
        {!deal.owner && access.write ? <Button type="button" size="sm" variant="outline" loading={give.isPending} onClick={() => giveTo(access.userId)}>Take it</Button> : null}
        {access.write && access.manage ? <Button type="button" size="sm" variant="ghost" aria-expanded={choosing} onClick={() => setChoosing(!choosing)}>Change owner</Button> : null}
      </div>
      {choosing ? (
        people.failed ? <QueryErrorLine error={people.failed} what="people of this shop" /> : (
          <ChoiceSelect aria-label="New owner" value={deal.owner?.id ?? ''} emptyLabel="Unassigned" disabled={people.loading || give.isPending} onValueChange={(to) => giveTo(to || null)}
            options={people.people.map((one) => ({ value: one.id, label: one.name }))} />
        )
      ) : null}
    </div>
  );
}

export default DealPage;

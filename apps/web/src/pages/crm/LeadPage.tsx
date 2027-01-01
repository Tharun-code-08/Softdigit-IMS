import { lazy, Suspense, useEffect, useState, Fragment, type ReactNode } from 'react';
import { Link, useNavigate, useParams, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { CommentsPanel } from '@/components/comments/CommentsPanel';
import { Button } from '@/components/ui/button';
import { Card } from '@/components/ui/card';
import { FileText, Leads, Lock, Phone } from '@/components/ui/icons';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { useCrmAccess } from '@/features/crm/access';
import { Avatar, Notice, Panel, StatusPill } from '@/features/crm/components/bits';
import { isNotFound, useLead, useSetup, useUndo } from '@/features/crm/hooks';
import { LeadDeals } from '@/features/crm/deals/LeadDeals';
import { CallForm } from '@/features/crm/lead/CallForm';
import { ConvertDialog } from '@/features/crm/lead/ConvertDialog';
import { FromForm } from '@/features/crm/lead/FromForm';
import { History } from '@/features/crm/lead/History';
import { Labels } from '@/features/crm/lead/Labels';
import { DeleteLead } from '@/features/crm/many/DeleteOne';
import { MergeLead } from '@/features/crm/many/Merge';
import { NeedCard, QualifyCard } from '@/features/crm/lead/NeedCard';
import { NextFollowUp } from '@/features/crm/lead/NextFollowUp';
import { GiveShop } from '@/features/crm/lead/OwnerField';
import { PersonCard } from '@/features/crm/lead/PersonCard';
import { QuotationDialog, Quotations } from '@/features/crm/lead/Quotations';
import { AutomationsCard } from '@/features/crm/lead/AutomationsCard';
import { ScoreCard } from '@/features/crm/lead/ScoreCard';
import { StatusDialog } from '@/features/crm/lead/StatusDialog';
import { StatusLine } from '@/features/crm/lead/StatusLine';
import { WorkCard, type WorkTab } from '@/features/crm/lead/WorkCard';
import { TasksCard } from '@/features/crm/tasks/Tasks';
import type { LeadDetail, Setup } from '@/features/crm/types';
import { dayText } from '@/features/crm/when';
import { companyLine, sourceName, statusName, telLink } from '@/features/crm/words';
import { useDocumentTitleOverride } from '@/hooks/use-document-title-override';
import { useIsPhoneScreen } from '@/hooks/use-is-phone-screen';
import { getApiErrorMessage } from '@/lib/api-error';

const MeetingsCard = lazy(() => import('@/features/crm/meetings/Meetings').then((one) => ({ default: one.MeetingsCard })));
const EmailDialog = lazy(() => import('@/features/crm/email/EmailDialog'));

export function LeadPage() {
  const { id = '' } = useParams();
  const lead = useLead(id);
  const setup = useSetup();
  useDocumentTitleOverride(lead.data?.name);
  // Also when an older answer is still here: the lead was given to somebody else, or taken back with its import.
  const gone = lead.isError && isNotFound(lead.error);
  return (
    <AppLayout>
      {gone ? (
        <EmptyState icon={Leads} title="Lead not found" description="It is gone, or it belongs to somebody else now." action={<Button asChild variant="outline"><Link to="/crm/leads">Back to the leads</Link></Button>} />
      ) : (
        <QueryState query={lead} what="lead" rows={8} cols={2} isEmpty={() => false}>{(data) => <LeadView key={data.id} lead={data} setup={setup.data} />}</QueryState>
      )}
    </AppLayout>
  );
}

/** Before staff call: what the person said about calls, unless they said yes. */
function callWarning(lead: LeadDetail): string | null {
  const calls = lead.permissions.find((one) => one.channel === 'PHONE' && one.purpose === 'ENQUIRY');
  if (!lead.phone || !calls || calls.state === 'YES') return null;
  return calls.state === 'NO' ? 'This person asked for no more contact. Do not call.' : 'We do not know whether this person agreed to be called. Ask them first when you speak.';
}

function LeadView({ lead, setup }: { lead: LeadDetail; setup: Setup | undefined }) {
  const access = useCrmAccess();
  const phoneScreen = useIsPhoneScreen();
  const undo = useUndo(lead.id);
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tab, setTab] = useState<WorkTab>('call');
  const [callOpen, setCallOpen] = useState(false);
  const [changing, setChanging] = useState(false);
  const [converting, setConverting] = useState<'convert' | 'quote' | null>(null);
  const [quoting, setQuoting] = useState(false);
  const [mailing, setMailing] = useState(false);

  /** After "Call": the form for how it went. On a phone it comes up over the page. */
  const askHowItWent = () => {
    if (!access.write) return;
    if (phoneScreen) {
      setCallOpen(true);
      return;
    }
    setTab('call');
    setTimeout(() => {
      const card = document.getElementById('crm-work');
      card?.scrollIntoView({ behavior: 'smooth', block: 'center' });
      card?.querySelector<HTMLElement>('[role="tabpanel"] button')?.focus({ preventScroll: true });
    });
  };
  // My day calls from its own list and comes here for the result.
  const called = params.get('call') === '1';
  useEffect(() => {
    if (!called) return;
    askHowItWent();
    setParams((now) => { const next = new URLSearchParams(now); next.delete('call'); return next; }, { replace: true });
    // Once per call.
  }, [called]); // eslint-disable-line react-hooks/exhaustive-deps

  const converted = lead.statusKind === 'CONVERTED';
  const on = setup?.document.features;
  const mayQuote = access.quote && lead.shop !== null && on?.quotations === true;
  const mayConvert = access.convert && lead.shop !== null && !converted;
  const warning = callWarning(lead);
  // A quotation needs a customer. Somebody who may not convert cannot start one from a lead that is none yet.
  const quote = lead.customerId ? () => setQuoting(true) : mayConvert ? () => setConverting('quote') : null;
  const afterConverting = () => {
    const goOn = mayQuote && (converting === 'quote' || setup?.document.conversion.startQuotation);
    setConverting(null);
    if (goOn) setQuoting(true);
  };

  // The side column, in the usual order. A role may have its own order, set in the CRM setup.
  const cards: Record<string, ReactNode> = {
    score: on?.aiScore || lead.addedPoints ? <ScoreCard lead={lead} judging={Boolean(on?.aiScore)} mayWrite={access.write} onMistake={() => setChanging(true)} /> : null,
    need: <NeedCard lead={lead} setup={setup} mayWrite={access.write} />,
    qualify: <QualifyCard lead={lead} />,
    person: <PersonCard lead={lead} mayWrite={access.write} askGstin={setup?.document.conversion.askGstin ?? false} />,
    form: <FromForm leadId={lead.id} />,
    deals: on?.deals ? <LeadDeals lead={lead} setup={setup} mayWrite={access.write} /> : null,
    quotations: on?.quotations ? <Quotations leadId={lead.id} mayQuote={access.quote} /> : null,
    automations: on?.automations ? <AutomationsCard leadId={lead.id} setup={setup} mayWrite={access.write} /> : null,
    comments: on?.comments ? <Card className="min-w-0 p-4"><CommentsPanel kind="crm/leads" recordId={lead.id} /></Card> : null,
    others: lead.otherLeads.length > 0 ? (
      <Panel title="Other leads of this person">
        <ul className="space-y-2 text-sm">
          {lead.otherLeads.map((one) => (
            <li key={one.id} className="flex flex-wrap items-center gap-2"><Link to={`/crm/leads/${one.id}`} className="font-medium text-primary hover:underline">{one.need || 'Lead without a need'}</Link><StatusPill setup={setup} statusKey={one.statusKey} /><span className="text-xs text-muted-foreground">{dayText(one.createdAt)}</span>{lead.manages && access.manage && one.statusKey !== 'converted' ? <MergeLead into={lead.id} other={one} /> : null}</li>
          ))}
        </ul>
      </Panel>
    ) : null,
  };
  return (
    <>
      <div className="flex items-start gap-3">
        <span className="hidden sm:inline"><Avatar name={lead.name} large /></span>
        <div className="min-w-0 flex-1">
          <PageHeader title={lead.name} description={companyLine(lead) || sourceName(setup, lead.sourceKey)} breadcrumbs={[{ label: 'CRM', href: '/crm/my-day' }, { label: 'Leads', href: '/crm/leads' }, { label: lead.name }]}>
            {lead.phone ? <Button asChild variant="outline"><a href={telLink(lead.phone)} onClick={askHowItWent}><Phone aria-hidden="true" /> Call</a></Button> : null}
            {on?.email && access.write && lead.email ? <Button variant="outline" onClick={() => setMailing(true)}>Email</Button> : null}
            {mayConvert ? <Button variant="outline" onClick={() => setConverting('convert')}>Convert to customer</Button> : null}
            {mayQuote && quote ? <Button onClick={quote}><FileText aria-hidden="true" /> Create quotation</Button> : null}
          </PageHeader>
        </div>
      </div>

      <div className="space-y-4">
        {warning ? <Notice warn>{warning}</Notice> : null}
        <StatusLine lead={lead} setup={setup} />
        <div className="flex flex-wrap items-center gap-x-4 gap-y-2 text-sm">
          {lead.closedReason ? <span>Closed: {lead.closedReason}</span> : null}
          <Labels lead={lead} mayWrite={access.write} />
          {lead.undo ? (
            <span className="flex flex-wrap items-center gap-2">
              <span className="text-muted-foreground">{lead.undo.rule}, so the status became {statusName(setup, lead.statusKey)}.</span>
              {access.write ? <Button type="button" size="sm" variant="outline" loading={undo.isPending} onClick={() => undo.mutate(undefined, { onSuccess: () => toast.success('Status taken back'), onError: (error) => toast.error(getApiErrorMessage(error, 'Could not take it back')) })}>Undo</Button> : null}
            </span>
          ) : null}
          {access.write && !converted ? <Button type="button" size="sm" variant="ghost" className="sm:ml-auto" onClick={() => setChanging(true)}>Change status</Button> : null}
          {lead.manages && access.manage && !converted ? <DeleteLead id={lead.id} name={lead.name} onDeleted={() => navigate('/crm/leads')} /> : null}
        </div>
        {lead.shop === null && access.company ? <Panel title="Give it to a shop"><GiveShop lead={lead} /></Panel> : null}

        <div className="grid gap-4 lg:grid-cols-[minmax(0,1.7fr)_minmax(0,1fr)]">
          <div className="min-w-0 space-y-4">
            <NextFollowUp lead={lead} mayWrite={access.write} />
            {access.write ? <WorkCard lead={lead} tab={tab} onTab={setTab} /> : null}
            {on?.meetings ? <Suspense fallback={null}><MeetingsCard of={{ leadId: lead.id }} shopId={lead.shop?.id ?? null} /></Suspense> : null}
            <TasksCard of={{ leadId: lead.id }} shopId={lead.shop?.id ?? null} />
            <History lead={lead} setup={setup} mayWrite={access.write} />
          </div>
          <div className="min-w-0 space-y-4">
            {lead.knownElsewhere ? (
              <Notice title="Already known in the company"><span className="flex gap-2"><Lock className="mt-0.5 h-4 w-4 shrink-0" aria-hidden="true" /><span>Another shop has a contact with this number. Details stay with that shop. Ask a manager to link them.</span></span></Notice>
            ) : null}
            {(setup?.pageCards ?? Object.keys(cards)).map((key) => <Fragment key={key}>{cards[key]}</Fragment>)}
          </div>
        </div>
      </div>

      <Sheet open={callOpen} onOpenChange={setCallOpen}>
        <SheetContent side="bottom" className="max-h-[85vh] overflow-y-auto rounded-t-lg">
          <SheetHeader className="mb-4"><SheetTitle>How did the call go?</SheetTitle><SheetDescription>{[lead.name, lead.phone].filter(Boolean).join(', ')}</SheetDescription></SheetHeader>
          <CallForm lead={lead} onSaved={() => setCallOpen(false)} />
        </SheetContent>
      </Sheet>
      <StatusDialog lead={lead} setup={setup} open={changing} onClose={() => setChanging(false)} />
      <ConvertDialog lead={lead} askGstin={setup?.document.conversion.askGstin ?? false} open={converting !== null} onClose={() => setConverting(null)} onConverted={afterConverting} />
      <QuotationDialog lead={lead} open={quoting} onClose={() => setQuoting(false)} />
      {mailing && lead.email ? <Suspense fallback={null}><EmailDialog about={{ leadId: lead.id }} to={lead.email} name={lead.name} permissions={lead.permissions} onClose={() => setMailing(false)} /></Suspense> : null}
    </>
  );
}

export default LeadPage;

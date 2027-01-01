import { lazy, Suspense, useState } from 'react';
import { toast } from 'sonner';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, FormErrorBanner, PageHeader, QueryState } from '@/components/shared';
import { ChoiceSelect } from '@/components/shared/choice-select';
import { Button } from '@/components/ui/button';
import { Lock } from '@/components/ui/icons';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Switch } from '@/components/ui/switch';
import { useCrmAccess } from '@/features/crm/access';
import { Panel } from '@/features/crm/components/bits';
import { useChangeSetup, useSetup, useShopPeople } from '@/features/crm/hooks';
import { AutomationsEditor } from '@/features/crm/setup/automations';
import { ChecksEditor, MoreFieldsEditor, checksProblem } from '@/features/crm/setup/checks';
import { PARTS, changedParts, draftOf, draftProblem } from '@/features/crm/setup/draft';
import { DealRulesEditor } from '@/features/crm/setup/deal-rules';
import { LostReasonsEditor, PipelinesEditor } from '@/features/crm/setup/pipelines';
import { Versions } from '@/features/crm/setup/Versions';
import { BoxesEditor, FieldsEditor, LoyaltyEditor, QuestionsEditor, RulesEditor, ScoringEditor, SourcesEditor, StatusesEditor } from '@/features/crm/setup/parts';
import type { CrmFeature, Setup, SetupPart } from '@/features/crm/types';
import { count, PRIORITIES } from '@/features/crm/words';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';

const Erasures = lazy(() => import('@/features/crm/people/ErasePerson').then((one) => ({ default: one.Erasures })));

/** A part that means nothing while its feature is off. */
const NEEDS_FEATURE: Partial<Record<SetupPart, CrmFeature>> = { scoring: 'aiScore', dashboardBoxes: 'dashboard', automations: 'automations', pipelines: 'deals', lostReasons: 'deals', dealRules: 'deals', service: 'serviceDesk', loyalty: 'loyalty', visits: 'visits' };

/** The parts of the CRM setup that SoftDigit opened to the owner. The rest is changed in the Control Center. */
export function CrmSettingsPage() {
  const setup = useSetup();
  // Counted up to throw the unsaved changes away.
  const [round, setRound] = useState(0);
  return (
    <AppLayout>
      <PageHeader title="CRM settings" description="Changes work at once, for everybody. Leads that exist keep their status and owner." />
      <QueryState query={setup} what="CRM settings" rows={6} cols={2} isEmpty={(data) => data.mayChange.length === 0} empty={<EmptyState icon={Lock} title="Nothing to change here" description="SoftDigit looks after this setup for you. Ask us when something should be different." />}>
        {(data) => <SettingsForm key={`${data.version} ${round}`} setup={data} onStartAgain={() => { void setup.refetch(); setRound(round + 1); }} />}
      </QueryState>
    </AppLayout>
  );
}

function SettingsForm({ setup, onStartAgain }: { setup: Setup; onStartAgain: () => void }) {
  const access = useCrmAccess();
  const change = useChangeSetup();
  const [draft, setDraft] = useState(() => draftOf(setup.document));
  const [problem, setProblem] = useState('');
  const people = useShopPeople(access.shops.map((one) => one.id), (setup.mayChange.includes('assignment') || setup.mayChange.includes('dealRules')) && access.company);
  const changes = changedParts(setup.document, draft, setup.mayChange);
  const many = Object.keys(changes).length;
  // Somebody else published in the meantime: these changes were made on an old setup.
  const overtaken = getApiErrorCode(change.error) === 'SETUP_CHANGED';

  const save = async () => {
    const wrong = draftProblem(draft) ?? checksProblem(draft.checks, draft);
    setProblem(wrong ?? '');
    if (wrong) return;
    try {
      // Awaited, not a callback of `mutate`: the new version replaces this form before such a callback would run.
      await change.mutateAsync({ version: setup.version, changes });
      toast.success('CRM settings saved');
    } catch (error) {
      setProblem(getApiErrorMessage(error, 'Could not save the settings'));
    }
  };

  const editors: Record<SetupPart, React.ReactNode> = {
    statuses: <StatusesEditor value={draft.statuses} onChange={(statuses) => setDraft((now) => ({ ...now, statuses }))} />,
    sources: <SourcesEditor value={draft.sources} onChange={(sources) => setDraft((now) => ({ ...now, sources }))} />,
    fields: <FieldsEditor value={draft.fields} live={setup.document.fields.map((one) => one.key)} questionKeys={draft.questions.map((one) => one.key)} onChange={(fields) => setDraft((now) => ({ ...now, fields }))} />,
    moreFields: <MoreFieldsEditor value={draft.moreFields} live={setup.document.moreFields} onChange={(moreFields) => setDraft((now) => ({ ...now, moreFields }))} />,
    checks: <ChecksEditor value={draft.checks} fields={draft} onChange={(checks) => setDraft((now) => ({ ...now, checks }))} />,
    questions: <QuestionsEditor value={draft.questions} onChange={(questions) => setDraft((now) => ({ ...now, questions }))} />,
    // Without the right to all shops the list of people is not whole, and a rule would seem to name people who left.
    assignment: !access.company
      ? <p className="text-sm">{draft.assignment.length === 0 ? 'There are no rules yet.' : `${count(draft.assignment.length, 'rule')} in use.`} Only somebody who sees the leads of all shops can change the rules.</p>
      : people.failed
      ? <FormErrorBanner message={getApiErrorMessage(people.failed, 'Could not load the people of your shops.')} />
      : people.loading ? <p className="text-sm text-muted-foreground">Loading the people of your shops…</p>
        : <RulesEditor value={draft.assignment} shops={access.shops} sources={draft.sources} people={people.people} onChange={(assignment) => setDraft((now) => ({ ...now, assignment }))} />,
    dashboardBoxes: <BoxesEditor value={draft.dashboardBoxes} onChange={(dashboardBoxes) => setDraft((now) => ({ ...now, dashboardBoxes }))} />,
    customerMoney: <span className="flex items-center gap-2"><Switch id="crm-customer-money" checked={draft.customerMoney} onCheckedChange={(customerMoney) => setDraft((now) => ({ ...now, customerMoney }))} /><Label htmlFor="crm-customer-money">Show invoices, payments and the balance</Label></span>,
    cleanup: <div className="flex flex-wrap items-center gap-2 text-sm"><span>Closed leads that never bought</span><ChoiceSelect aria-label="Cleaning up" className="w-44" value={draft.cleanup.closedLeadMonths ? String(draft.cleanup.closedLeadMonths) : ''} emptyLabel="stay" onValueChange={(months) => setDraft((now) => ({ ...now, cleanup: { closedLeadMonths: months ? Number(months) : null } }))} options={[...new Set([6, 12, 24, 36, 60, ...(draft.cleanup.closedLeadMonths ? [draft.cleanup.closedLeadMonths] : [])])].sort((a, b) => a - b).map((months) => ({ value: String(months), label: `go after ${months} months` }))} /></div>,
    loyalty: <LoyaltyEditor value={draft.loyalty} onChange={(loyalty) => setDraft((now) => ({ ...now, loyalty }))} />,
    visits: <div className="flex flex-wrap items-center gap-2 text-sm"><span>The place of a visit</span><ChoiceSelect aria-label="The place of a visit" className="w-44" value={String(draft.visits.keepPlaceDays)} onValueChange={(days) => setDraft((now) => ({ ...now, visits: { keepPlaceDays: Number(days) } }))} options={[...new Set([7, 30, 60, 90, 180, 365, draft.visits.keepPlaceDays])].sort((a, b) => a - b).map((days) => ({ value: String(days), label: `is kept for ${days} days` }))} /></div>,
    service: <div className="flex flex-wrap items-center gap-3 text-sm">{PRIORITIES.map(({ value, label }) => <label key={value} className="flex items-center gap-2">{label} <Input type="number" min={1} max={720} className="w-20" aria-label={`Working hours, ${label}`} value={draft.service.hours[value] || ''} onChange={(event) => setDraft((now) => ({ ...now, service: { hours: { ...now.service.hours, [value]: Math.round(Number(event.target.value)) } } }))} /> hours</label>)}</div>,
    pipelines: <PipelinesEditor value={draft.pipelines} live={setup.document.pipelines} version={setup.version} unsaved={many > 0} onChange={(pipelines) => setDraft((now) => ({ ...now, pipelines }))} />,
    lostReasons: <LostReasonsEditor value={draft.lostReasons} live={setup.document.lostReasons.map((one) => one.key)} onChange={(lostReasons) => setDraft((now) => ({ ...now, lostReasons }))} />,
    dealRules: !access.company ? <p className="text-sm">{count(draft.dealRules.length, 'rule')} in use. Only somebody who sees the leads of all shops can change them.</p>
      : people.failed ? <FormErrorBanner message={getApiErrorMessage(people.failed, 'Could not load the people of your shops.')} />
      : <DealRulesEditor value={draft.dealRules} pipelines={draft.pipelines} people={people.people} onChange={(dealRules) => setDraft((now) => ({ ...now, dealRules }))} />,
    scoring: <ScoringEditor value={draft.scoring} onChange={(scoring) => setDraft((now) => ({ ...now, scoring }))} />,
    automations: <AutomationsEditor value={draft.automations} setup={setup.document} onChange={(automations) => setDraft((now) => ({ ...now, automations }))} />,
  };

  return (
    <div className="space-y-4">
      {PARTS.filter(({ part }) => setup.mayChange.includes(part) && (NEEDS_FEATURE[part] === undefined || setup.document.features[NEEDS_FEATURE[part]])).map(({ part, title, hint }) => (
        <Panel key={part} title={title}><p className="mb-4 -mt-2 text-sm text-muted-foreground">{hint}</p>{editors[part]}</Panel>
      ))}
      <Versions version={setup.version} />
      {access.owner ? <Suspense fallback={null}><Erasures /></Suspense> : null}
      <FormErrorBanner message={problem} />
      {many > 0 ? (
        <div className="sticky bottom-3 z-20 flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 shadow-lg max-md:bottom-20 md:pr-36" role="region" aria-label="Unsaved changes">
          <p className="text-sm font-medium">{overtaken ? 'These settings are old. Load them again and repeat your change.' : `${count(many, 'part')} changed, not saved yet`}</p>
          <div className="ml-auto flex gap-2">
            <Button type="button" variant="outline" disabled={change.isPending} onClick={onStartAgain}>{overtaken ? 'Load again' : 'Discard'}</Button>
            {overtaken ? null : <Button type="button" loading={change.isPending} onClick={() => void save()}>Save changes</Button>}
          </div>
        </div>
      ) : null}
    </div>
  );
}

export default CrmSettingsPage;

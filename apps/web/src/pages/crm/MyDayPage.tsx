import { lazy, Suspense, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { EmptyState, PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Calendar, Phone } from '@/components/ui/icons';
import { useCrmAccess } from '@/features/crm/access';
import { Chips, StatusPill } from '@/features/crm/components/bits';
import { useMyDay, useSetup } from '@/features/crm/hooks';
import { FailedRuns } from '@/features/crm/lead/AutomationsCard';
import { AddTask, AllTasks, TaskRow } from '@/features/crm/tasks/Tasks';
import type { Lead, MyDay, Task } from '@/features/crm/types';
import type { Meeting } from '@/features/crm/meetings/hooks';
import { agoText, isOverdue, longToday, timeText, whenText } from '@/features/crm/when';
import { sourceName, telLink } from '@/features/crm/words';
import { cn } from '@/lib/cn';

// Fetched only where they are on.
const AddMeeting = lazy(() => import('@/features/crm/meetings/Meetings').then((one) => ({ default: one.AddMeeting })));
const MeetingRow = lazy(() => import('@/features/crm/meetings/Meetings').then((one) => ({ default: one.MeetingRow })));
const Visits = lazy(() => import('@/features/crm/visits/Visits'));
const VIEWS = [{ value: 'day', label: 'Today' }, { value: 'tasks', label: 'All tasks' }, { value: 'visits', label: 'Visits' }] as const;

/** The person's own list for today: who to get back to, and what else is to be done. */
export function MyDayPage() {
  const day = useMyDay();
  const setup = useSetup();
  const access = useCrmAccess();
  const [params, setParams] = useSearchParams();
  const on = setup.data?.document.features;
  const views = VIEWS.filter(({ value }) => value !== 'visits' || on?.visits);
  const view = views.find((one) => one.value === params.get('view'))?.value ?? 'day';
  const meetingItem = (meeting: Meeting) => <li key={meeting.id} className="rounded-xl border border-border bg-card p-3"><ul><Suspense fallback={<li>{meeting.title}</li>}><MeetingRow meeting={meeting} /></Suspense></ul></li>;
  const toDo = (task: Task) => <li key={task.id} className="rounded-xl border border-border bg-card p-3"><ul><TaskRow task={task} /></ul></li>;
  const planned = (lead: MyDay['today'][number]) => <Item key={lead.id} lead={lead} when={planText(lead)} late={isOverdue(lead.followUp?.dueAt ?? lead.nextFollowUpAt ?? '')} text={lead.followUp?.body || lead.need} right={<CallButton lead={lead} mayWrite={access.write} />} />;

  return (
    <AppLayout>
      <PageHeader title="My day" description={longToday()}>{access.write && on?.meetings ? <Suspense fallback={null}><AddMeeting /></Suspense> : null}{access.write ? <AddTask /> : null}</PageHeader>
      <Chips label="What to show" quiet className="mb-4" options={views} value={view} onChange={(next) => setParams(next === 'day' ? {} : { view: next }, { replace: true })} />
      {view === 'day' && day.data?.calls?.goal ? <p role="status" className="mb-4 text-sm">Calls today: <span className="font-semibold tabular-nums">{day.data.calls.made}</span> of {day.data.calls.goal}{day.data.calls.made >= day.data.calls.goal ? '. Goal reached.' : ''}</p> : null}
      {view === 'tasks' ? <AllTasks /> : view === 'visits' ? <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading…</p>}><Visits /></Suspense> : <QueryState query={day} what="day" rows={5} cols={2} isEmpty={(data) => data.overdue.length + data.today.length + data.fresh.length + data.tasks.overdue.length + data.tasks.today.length + (data.meetings ? data.meetings.today.length + data.meetings.open.length : 0) + (data.birthdays?.length ?? 0) === 0}
        empty={<EmptyState icon={Calendar} title="Nothing planned for today" description="Follow-ups you plan, tasks and new leads you get show here." action={<Button asChild variant="outline"><Link to="/crm/leads?quick=unassigned">See unassigned leads</Link></Button>} />}>
        {(data) => (
          <div className="max-w-2xl space-y-6">
            <Group title="Meetings today">{(data.meetings?.today ?? []).map(meetingItem)}</Group>
            <Group title="How did these meetings go?">{(data.meetings?.open ?? []).map(meetingItem)}</Group>
            <Group title="Overdue">{[...data.overdue.map(planned), ...data.tasks.overdue.map(toDo)]}</Group>
            <Group title="Today">{[...data.today.map(planned), ...data.tasks.today.map(toDo)]}</Group>
            <Group title="Birthdays today">{(data.birthdays ?? []).map((one) => <li key={one.id} className="flex flex-wrap items-center gap-3 rounded-xl border border-border bg-card p-3 text-sm"><Link to={`/crm/people/${one.id}`} className="font-semibold hover:underline">{one.name}</Link>{one.phone ? <a href={telLink(one.phone)} className="text-primary hover:underline">{one.phone}</a> : null}</li>)}</Group>
            <Group title="New for you">
              {data.fresh.map((lead) => <Item key={lead.id} lead={lead} when={`${agoText(lead.createdAt)}, ${sourceName(setup.data, lead.sourceKey).toLowerCase()}`} text={lead.need} right={<span className="flex items-center gap-2"><StatusPill setup={setup.data} statusKey={lead.statusKey} kind={lead.statusKind} /><CallButton lead={lead} mayWrite={access.write} /></span>} />)}
            </Group>
          </div>
        )}
      </QueryState>}
      {view === 'day' && setup.data?.document.features.automations ? <div className="mt-6 max-w-2xl"><FailedRuns mayWrite={access.write} /></div> : null}
    </AppLayout>
  );
}

function planText({ followUp, nextFollowUpAt }: MyDay['today'][number]): string {
  const at = followUp?.dueAt ?? nextFollowUpAt;
  if (!at) return '';
  return isOverdue(at) ? whenText(at) : timeText(at);
}

function Group({ title, children }: { title: string; children: ReactNode[] }) {
  if (children.length === 0) return null;
  return (
    <section aria-label={title}>
      <h2 className="mb-2 text-sm font-semibold text-muted-foreground">{title} <span className="font-normal">({children.length})</span></h2>
      <ul className="space-y-2">{children}</ul>
    </section>
  );
}

function Item({ lead, when, late, text, right }: { lead: Lead; when: string; late?: boolean; text: string; right: ReactNode }) {
  return (
    <li className="flex items-center gap-3 rounded-xl border border-border bg-card p-3">
      <div className="min-w-0 flex-1 text-sm">
        <Link to={`/crm/leads/${lead.id}`} className="font-semibold hover:underline">{lead.name}</Link>
        <p className={cn('text-muted-foreground', late && 'font-medium text-destructive')}>{when}</p>
        {text ? <p className="line-clamp-2 text-muted-foreground">{text}</p> : null}
      </div>
      {right}
    </li>
  );
}

/** Starts the call, and opens the lead for how it went. */
function CallButton({ lead, mayWrite }: { lead: Lead; mayWrite: boolean }) {
  const navigate = useNavigate();
  if (!lead.phone) return null;
  return (
    <Button asChild size="icon" className="h-10 w-10 shrink-0 rounded-full">
      <a href={telLink(lead.phone)} aria-label={`Call ${lead.name}`} title={`Call ${lead.name}`} onClick={() => { if (mayWrite) navigate(`/crm/leads/${lead.id}?call=1`); }}><Phone aria-hidden="true" /></a>
    </Button>
  );
}

export default MyDayPage;

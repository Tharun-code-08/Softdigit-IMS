import { lazy, Suspense, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { money } from '@/features/crm/deals/DealList';
import { Chips } from '@/features/crm/components/bits';
import { useSetup } from '@/features/crm/hooks';
import { useCalendar } from '@/features/crm/reports/hooks';
import type { CrmCalendar } from '@/features/crm/types';
import { timeText } from '@/features/crm/when';
import { cn } from '@/lib/cn';

const Booking = lazy(() => import('@/features/crm/meetings/Booking'));
const VIEWS = [{ value: 'month', label: 'Month' }, { value: 'booking', label: 'Booking page and your own calendar' }] as const;

const WEEKDAYS = ['Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat', 'Sun'];
const monthOf = (date: Date) => `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}`;
const monthName = (month: string) => new Intl.DateTimeFormat('en-IN', { month: 'long', year: 'numeric' }).format(new Date(`${month}-01T00:00:00`));

/** Meetings, follow-ups, tasks and the deals expected, day by day. */
export function CrmCalendarPage() {
  const [params, setParams] = useSearchParams();
  const meetings = useSetup().data?.document.features.meetings === true;
  const view = meetings && params.get('view') === 'booking' ? 'booking' : 'month';
  const [month, setMonth] = useState(() => monthOf(new Date()));
  const calendar = useCalendar(month);
  const move = (by: number) => setMonth(monthOf(new Date(Number(month.slice(0, 4)), Number(month.slice(5)) - 1 + by, 1)));
  return (
    <AppLayout>
      <PageHeader title="Calendar" description={meetings ? 'Meetings, follow-ups, tasks and expected deals' : 'Follow-ups, tasks and expected deals'}>
        {view === 'month' ? (
          <>
            <Button type="button" variant="outline" size="sm" onClick={() => move(-1)}>Earlier</Button>
            <p className="text-sm font-medium" aria-live="polite">{monthName(month)}</p>
            <Button type="button" variant="outline" size="sm" onClick={() => move(1)}>Later</Button>
          </>
        ) : null}
      </PageHeader>
      {meetings ? <Chips quiet label="What to show" className="mb-4" options={VIEWS} value={view} onChange={(next) => setParams(next === 'booking' ? { view: next } : {}, { replace: true })} /> : null}
      {view === 'booking' ? <Suspense fallback={<p role="status" className="text-sm text-muted-foreground">Loading…</p>}><Booking /></Suspense> : <QueryState query={calendar} what="calendar" rows={6} cols={4} isEmpty={() => false}>{(data) => <Month data={data} />}</QueryState>}
    </AppLayout>
  );
}

/** A grid of weeks on a wide screen; on a narrow one the days that have something, one under another. */
function Month({ data }: { data: CrmCalendar }) {
  const [year, month] = [Number(data.month.slice(0, 4)), Number(data.month.slice(5))];
  const days = new Date(year, month, 0).getDate();
  const blank = (new Date(year, month - 1, 1).getDay() + 6) % 7;
  const nothing = data.followUps.length + data.deals.length + data.tasks.length + (data.meetings?.length ?? 0) === 0;
  return (
    <>
      {nothing ? <p className="mb-3 text-sm text-muted-foreground">Nothing is planned in this month.</p> : null}
      <div aria-hidden="true" className="mb-1 hidden grid-cols-7 gap-1 text-xs text-muted-foreground md:grid">{WEEKDAYS.map((one) => <span key={one}>{one}</span>)}</div>
      <ol className="grid gap-1 md:grid-cols-7">
        {Array.from({ length: blank }, (_, i) => <li key={`blank ${i}`} aria-hidden="true" className="hidden md:block" />)}
        {Array.from({ length: days }, (_, i) => {
          const date = `${data.month}-${String(i + 1).padStart(2, '0')}`;
          const followUps = data.followUps.filter((one) => one.day === date);
          const deals = data.deals.filter((one) => one.day === date);
          const tasks = data.tasks.filter((one) => one.day === date);
          const meetings = (data.meetings ?? []).filter((one) => one.day === date);
          return (
            <li key={date} className={cn('min-w-0 rounded-lg border border-border bg-card p-2 text-xs', followUps.length + deals.length + tasks.length + meetings.length === 0 && 'hidden md:block')}>
              <p className="mb-1 font-semibold tabular-nums">{i + 1}</p>
              <ul className="space-y-1">
                {meetings.map((one) => (
                  <li key={one.id} className={cn('truncate font-medium', one.done && 'text-muted-foreground')} title={[one.title, one.owner].filter(Boolean).join(' · ')}>{timeText(one.startsAt)} {one.title}</li>
                ))}
                {followUps.map((one) => (
                  <li key={one.id}><Link to={`/crm/leads/${one.leadId}`} className={cn('block truncate', one.done && 'text-muted-foreground line-through')} title={[one.name, one.note, one.owner].filter(Boolean).join(' · ')}>Call {one.name}</Link></li>
                ))}
                {tasks.map((one) => (
                  <li key={one.id}><Link to="/crm/my-day?view=tasks" className={cn('block truncate', one.done && 'text-muted-foreground line-through')} title={[one.title, one.owner].filter(Boolean).join(' · ')}>{one.title}</Link></li>
                ))}
                {deals.map((one) => (
                  <li key={one.id}><Link to={`/crm/deals/${one.id}`} className="block truncate text-primary" title={[one.title, one.owner].filter(Boolean).join(' · ')}>{one.title} {money(one.value)}</Link></li>
                ))}
              </ul>
            </li>
          );
        })}
      </ol>
    </>
  );
}

export default CrmCalendarPage;

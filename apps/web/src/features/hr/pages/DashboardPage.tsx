import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useHr } from '../api/hooks';
import { formatLongDay, formatMonth } from '../data/dates';
import type { Dashboard } from '../data/types';
import { useMe } from '../me';
import { Avatar, Banner, ButtonLink, Card, CardTitle, EmptyState, TextLink, Tile } from '../ui/basics';
import { BarChart } from '../ui/charts';
import { HrIcon, type HrIconName } from '../ui/icons';
import { Loaded, PageHeader, Segmented } from '../ui/page';
import { people } from './shared';

export function DashboardPage() {
  const { firstName, company, now } = useMe();
  const dashboard = useHr('dashboard');
  const hour = Number(now.slice(11, 13));
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening';
  return (
    <Loaded query={dashboard}>
      {(data) => (
        <>
          <PageHeader
            crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Dashboard' }]}
            title={`${greeting}, ${firstName}`}
            subtitle={data.attendanceOn ? `${formatLongDay(data.today)}. ${data.shop}` : formatLongDay(data.today)}
            actions={(
              <>
                {data.attendanceOn && <ButtonLink look="secondary" icon="smartphone" to="/hr/employees?invite=choose">Invite to the app</ButtonLink>}
                <ButtonLink icon="plus" to="/hr/employees/new">Add employee</ButtonLink>
              </>
            )}
          />
          {data.attendanceOn ? <Today data={data} /> : <SwitchedOff data={data} company={company} />}
        </>
      )}
    </Loaded>
  );
}

function SwitchedOff({ data, company }: { data: Dashboard; company: string }) {
  return (
    <>
      <Banner
        tone="info"
        title={`Attendance and leave are switched off for ${company}`}
        message="Turn them on in Settings when shifts, shops and leave types are ready."
        action={<TextLink to="/hr/settings">Open settings</TextLink>}
      />
      <div className="flex gap-4">
        <RosterTile count={data.roster} />
        <NoticeTile count={data.onNotice} />
        <Tile title="Not invited" value={data.access['not-invited']} caption={people(data.access['not-invited'])} icon="smartphone" to="/hr/employees" />
      </div>
      <EmptyState icon="clock" title="Nothing to show for today yet" body="Attendance, leave and approvals appear here once they are switched on." />
    </>
  );
}

const RosterTile = ({ count }: { count: number }) => <Tile title="On the roster" value={count} caption="people" icon="people" to="/hr/employees" />;
const NoticeTile = ({ count }: { count: number }) => <Tile title="On notice" value={count} caption={people(count)} icon="logout" to="/hr/employees?status=notice" />;

function Today({ data }: { data: Dashboard }) {
  const [span, setSpan] = useState<'1W' | '1M' | '3M'>('1W');
  return (
    <>
      <div className="flex gap-4">
        <RosterTile count={data.roster} />
        <Tile title="Present today" value={data.present} caption={`of ${data.roster}`} icon="check-circle" to="/hr/attendance?show=present" />
        <Tile title="Waiting for approval" value={data.waiting} caption={data.waiting === 1 ? 'request' : 'requests'} icon="clock" tone="violet" to="/hr/approvals" />
        <NoticeTile count={data.onNotice} />
      </div>
      <div className="flex items-start gap-5">
        <Card className="flex-1 p-5">
          <div className="flex items-center justify-between gap-4">
            <div>
              <h2 className="hr-headline">On time</h2>
              <p className="hr-foot mt-0.5 text-hr-muted">{span === '1W' ? 'People checked in before their shift started' : 'People checked in before their shift started, on an average day'}</p>
            </div>
            <Segmented label="Period" value={span} onChange={setSpan} options={['1W', '1M', '3M']} />
          </div>
          <BarChart bars={data.onTime[span]} max={data.roster} maxLabel={`${data.roster} in team`} />
        </Card>
        <Card className="w-[420px]">
          <CardTitle>Needs attention</CardTitle>
          <ul><AttentionRows data={data} /></ul>
        </Card>
      </div>
      <div className="flex items-start gap-5">
        <Card className="flex-1">
          <CardTitle action={<TextLink to="/hr/leave/calendar">Leave calendar</TextLink>}>Away today</CardTitle>
          <ul>
            {data.away.map((person) => (
              <li key={`${person.employeeId} ${person.text}`} className="flex items-center gap-2.5 border-t border-hr-pressed px-4 py-3">
                <Avatar name={person.name} />
                <span><span className="hr-sub-strong block">{person.name}</span><span className="hr-foot block text-hr-muted">{person.text}</span></span>
              </li>
            ))}
            {data.away.length === 0 && <li className="hr-sub border-t border-hr-pressed px-4 py-3 text-hr-muted">Everyone is in today.</li>}
          </ul>
        </Card>
        <Card className="flex-1">
          <CardTitle action={<TextLink to="/hr/employees">Employees</TextLink>}>App access</CardTitle>
          <dl>
            {([['Using the app', data.access.using], ['Invited, not signed in yet', data.access.invited], ['Not invited', data.access['not-invited']]] as const).map(([label, count]) => (
              <div key={label} className="hr-sub flex justify-between border-t border-hr-pressed px-4 py-3"><dt>{label}</dt><dd className="font-semibold tabular-nums">{count}</dd></div>
            ))}
          </dl>
        </Card>
      </div>
    </>
  );
}

function AttentionRows({ data }: { data: Dashboard }) {
  const rows: { icon: HrIconName; title: string; text: string; to: string }[] = [];
  if (data.flagged) rows.push({ icon: 'warning', title: `${data.flagged} flagged ${data.flagged === 1 ? 'check-in' : 'check-ins'} today`, text: 'Outside the shop, sent late, no location', to: '/hr/attendance?show=flagged' });
  if (data.oldestWaiting) {
    const day = data.oldestWaiting.slice(0, 10);
    rows.push({ icon: 'check-circle', title: `${data.waiting} ${data.waiting === 1 ? 'request' : 'requests'} waiting`, text: `The oldest is from ${day === data.today ? 'today' : formatLongDay(day).split(',')[0]}`, to: '/hr/approvals' });
  }
  if (data.unlockedMonth) {
    const { month, review } = data.unlockedMonth;
    rows.push({ icon: 'lock', title: `${formatMonth(month).split(' ')[0]} is not locked`, text: review ? `${review} ${review === 1 ? 'day' : 'days'} still need review` : 'Ready to lock', to: `/hr/attendance/month?month=${month}` });
  }
  rows.push({ icon: 'file', title: `${formatMonth(data.payroll.month).split(' ')[0]} payroll`, text: data.payroll.state, to: data.payroll.state === 'No run yet' ? '/hr/payroll' : `/hr/payroll/runs/${data.payroll.month}` });
  return rows.map((row) => (
    <li key={row.title} className="border-t border-hr-pressed">
      <Link to={row.to} className="flex h-[66px] items-center gap-3 px-4 transition-colors hover:bg-hr-subtle">
        <span className="flex size-10 items-center justify-center rounded-full bg-hr-subtle"><HrIcon name={row.icon} size={20} /></span>
        <span className="min-w-0 flex-1"><span className="hr-body-medium block">{row.title}</span><span className="hr-foot block text-hr-muted">{row.text}</span></span>
        <HrIcon name="chevron" size={18} className="text-hr-muted" />
      </Link>
    </li>
  ));
}

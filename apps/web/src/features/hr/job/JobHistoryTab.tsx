import { useState, type ReactNode } from 'react';
import { JOB_FIELDS, useEmployeeJob, useTakeBackJobChange, type EmployeeJob, type JobLine } from '@/hooks/use-employee-job';
import { useHrHome } from '@/hooks/use-hr-home';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { cn } from '@/lib/cn';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDay, longDayText } from '../data/dates';
import { jobTabPath } from '../employees/form-link';
import { companyToday, LEAVE_MAY_BE_OPEN, leaverRunPath } from '../payroll/payroll-format';
import { saveProblem } from '../roster/save-problem';
import { Badge, Banner, Button, Card, CardTitle, Note, TextLink } from '../ui/basics';
import { Confirm, focusCard } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import type { StatusName } from '../ui/status';
import { ChangeJobDrawer } from './ChangeJobDrawer';
import { changedMeanwhile, dayOf, factText, JOB_FIELD, labelOf, LEAVING_KINDS } from './job-text';
import { JoiningDayDialog, LastDayDialog, TakeBackLastDayDialog, type Person } from './LastDayDialogs';

const STATE = { PAST: 'ended', CURRENT: 'current', COMING: 'upcoming' } as const satisfies Record<JobLine['state'], StatusName>;

type JobWindow = 'change' | 'last-day' | 'take-back-last-day' | 'joining-day';
type Open = JobWindow | { takeBack: JobLine } | null;

/** The tab "Job history" of one employee: the job of today, every change with its start day, and the last day. */
export function JobHistoryTab({ employee, isOwn }: { employee: Person; isOwn: boolean }) {
  const { id: employeeId, name } = employee;
  const query = useEmployeeJob(employeeId);
  const today = companyToday();
  const [open, setOpen] = useState<Open>(null);
  return (
    <Loaded query={query}>
      {(job) => {
        if (!job) return null;
        const { canChange, leads, lines } = job;
        const shared = { today, job, onClose: () => setOpen(null) };
        const ofJob = { ...shared, employeeId, name };
        const ofPerson = { ...shared, person: employee };
        const isActive = employee.status === 'ACTIVE' && employee.isActive;
        return (
          <div className="flex flex-col gap-5">
            {isOwn && <Note icon="info">This is your own record. Only the Owner can change your job, your joining day and your last day.</Note>}
            <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
              <Card tabIndex={-1} aria-label="Job history">
                <CardTitle action={canChange && <Button size="small" icon="edit" onClick={() => setOpen('change')}>Change the job</Button>}>Job history</CardTitle>
                <ol>
                  {lines.map((line, index) => (
                    <HistoryLine key={line.from ?? 'first'} line={line} before={lines[index + 1]} joiningDay={job.joiningDay} onTakeBack={canChange && line.from && line.from > today ? () => setOpen({ takeBack: line }) : undefined} />
                  ))}
                </ol>
              </Card>
              <div className="flex min-w-0 flex-col gap-5">
                <JobNow job={job} today={today} hasLeft={employee.status === 'EXITED' || !employee.isActive} />
                <FirstAndLastDay job={job} isActive={isActive} onOpen={setOpen} />
                {job.lastDay && job.lastDay.day <= today && <LastPay employeeId={employeeId} isOwn={isOwn} />}
                {leads.length > 0 && (
                  <Card>
                    <CardTitle>Reports to {name}</CardTitle>
                    <ul>{leads.map((person) => <li key={person.id} className="border-t border-hr-pressed px-4 py-3"><TextLink to={jobTabPath(person.id)} className="break-words">{person.name}</TextLink></li>)}</ul>
                  </Card>
                )}
              </div>
            </div>
            {open === 'change' && <ChangeJobDrawer {...ofJob} />}
            {open === 'last-day' && <LastDayDialog {...ofPerson} />}
            {open === 'take-back-last-day' && <TakeBackLastDayDialog {...ofPerson} />}
            {open === 'joining-day' && <JoiningDayDialog {...ofPerson} />}
            {open !== null && typeof open === 'object' && <TakeBackChange {...ofJob} line={open.takeBack} />}
          </div>
        );
      }}
    </Loaded>
  );
}

const enteredBy = (by: string, at: string) => `Entered by ${by} on ${formatDay(dayOf(at))}`;

/** `onTakeBack`: only for a change that has not started. Before somebody joins, that can also be the one of the joining day. */
function HistoryLine({ line, before, joiningDay, onTakeBack }: { line: JobLine; before?: JobLine; joiningDay: string | null; onTakeBack?: () => void }) {
  const { from, state, reason, by, at } = line;
  const title = from ? `From ${formatDay(from)}` : joiningDay ? `Since joining, ${formatDay(joiningDay)}` : 'Since joining';
  return (
    <li className="border-t border-hr-pressed px-4 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="hr-sub-strong">{title}</h3>
        <Badge status={STATE[state]} />
        {onTakeBack && <Button look="tertiary" size="small" className="-my-2 ml-auto" aria-label={`Take back the change from ${formatDay(from!)}`} onClick={(event) => { focusCard(event.currentTarget); onTakeBack(); }}>Take back</Button>}
      </div>
      <dl className="mt-2 flex flex-col gap-1.5">
        {(before ? line.changed : JOB_FIELDS.filter((field) => line[field])).map((field) => (
          <div key={field} className="hr-sub flex flex-wrap gap-x-2">
            <dt className="w-[140px] shrink-0 text-hr-muted">{JOB_FIELD[field]}</dt>
            <dd className="min-w-0 break-words">
              {factText(field, line)}
              {before && factText(field, before) !== factText(field, line) && <span className="text-hr-muted">, before: {factText(field, before)}</span>}
            </dd>
          </div>
        ))}
      </dl>
      {reason && <p className="hr-sub mt-2 wrap-anywhere">Reason: {reason}</p>}
      {by && at && <p className="hr-foot mt-1 text-hr-muted">{enteredBy(by, at)}</p>}
    </li>
  );
}

/** For somebody whose last pay is open, once their last day has come. */
function LastPay({ employeeId, isOwn }: { employeeId: string; isOwn: boolean }) {
  const user = useAuthStore((s) => s.user);
  const home = useHrHome(hasPermission(user, 'payroll:read')).data;
  const pay = home && typeof home === 'object' ? home.lastPays?.find(({ id }) => id === employeeId) : undefined;
  if (!pay) return null;
  return (
    <Banner
      tone={pay.payOpen ? 'warning' : 'info'}
      title={pay.payOpen ? `The last pay is due on ${longDayText(pay.due)}.` : LEAVE_MAY_BE_OPEN}
      action={hasPermission(user, 'payroll:manage') && !isOwn && <TextLink to={leaverRunPath(employeeId)}>Start the leaver run</TextLink>}
    />
  );
}

function Fact({ label, children, action }: { label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="border-t border-hr-pressed px-4 py-3">
      <dl className="flex items-start justify-between gap-4">
        <dt className="hr-sub shrink-0 text-hr-muted">{label}</dt>
        <dd className="hr-sub-strong min-w-0 text-right wrap-anywhere">{children}</dd>
      </dl>
      {action && <div className="-mx-3.5 mt-1 flex flex-wrap justify-end">{action}</div>}
    </div>
  );
}

function JobNow({ job: { lines, joiningDay, lastDay }, today, hasLeft }: { job: EmployeeJob; today: string; hasLeft: boolean }) {
  const line = lines.find((entry) => entry.state === 'CURRENT');
  if (!line) return null;
  // Before the first day and after the last one there is no job of today.
  const title = joiningDay && joiningDay > today ? 'Job on the joining day' : hasLeft && lastDay && lastDay.day !== today ? 'Job on the last day' : 'Job today';
  return (
    <Card>
      <CardTitle>{title}</CardTitle>
      {JOB_FIELDS.map((field) => <Fact key={field} label={JOB_FIELD[field]}><span className={cn(factText(field, line) === 'Not chosen' && 'text-hr-muted')}>{factText(field, line)}</span></Fact>)}
    </Card>
  );
}

/** `isActive`: works here and is not on notice. Everybody else can come back, also without a last day. */
function FirstAndLastDay({ job: { lastDay, joiningDay, hrLogin, canChange }, isActive, onOpen }: { job: EmployeeJob; isActive: boolean; onOpen: (opened: JobWindow) => void }) {
  const small = (label: string, spoken: string, opened: JobWindow) => (
    <Button look="tertiary" size="small" aria-label={spoken} onClick={(event) => { if (opened !== 'joining-day') focusCard(event.currentTarget); onOpen(opened); }}>{label}</Button>
  );
  return (
    <Card tabIndex={-1} aria-label="First and last day">
      <CardTitle>First and last day</CardTitle>
      <Fact label="Joining day" action={canChange && small('Change', 'Change the joining day', 'joining-day')}>{joiningDay ? formatDay(joiningDay) : 'None'}</Fact>
      <Fact
        label="Last day"
        action={canChange && (lastDay
          ? <>{small('Change', 'Change the last day', 'last-day')}{small('Take back', 'Take back the last day', 'take-back-last-day')}</>
          : <>{small('Enter the last day', 'Enter the last day', 'last-day')}{!isActive && small('Set back to Active', 'Set back to Active', 'take-back-last-day')}</>)}
      >
        {lastDay ? formatDay(lastDay.day) : 'None'}
      </Fact>
      {lastDay && (
        <>
          <Fact label="How the job ends">{labelOf(LEAVING_KINDS, lastDay.kind)}</Fact>
          {lastDay.reason && <Fact label="Reason">{lastDay.reason}</Fact>}
          {(lastDay.loginClosedAt || lastDay.loginSendsUntil) && (
            <Fact label={hrLogin ? 'Login' : 'Login of the phone app'}>{lastDay.loginClosedAt ? `Closed on ${formatDay(dayOf(lastDay.loginClosedAt))}` : `Closes after ${formatDay(lastDay.loginSendsUntil!)}`}</Fact>
          )}
          {lastDay.by && <p className="hr-foot border-t border-hr-pressed px-4 py-3 text-hr-muted">{enteredBy(lastDay.by, lastDay.at)}</p>}
        </>
      )}
    </Card>
  );
}

function TakeBackChange({ employeeId, name, job, line, onClose }: { employeeId: string; name: string; job: EmployeeJob; line: JobLine; onClose: () => void }) {
  const takeBack = useTakeBackJobChange(employeeId);
  // Of the job that the question was asked about. The one behind the window can be a newer one by now.
  const [version] = useState(job.version);
  const [problem, setProblem] = useState('');

  async function confirm() {
    setProblem('');
    try {
      await takeBack.mutateAsync({ from: line.from!, version });
      showActionSuccess({ message: 'Coming change taken back' });
      onClose();
    } catch (err: unknown) {
      const changed = changedMeanwhile(err);
      if (!changed) return setProblem(saveProblem(err, []).window);
      showActionError({ message: `${changed} Nothing was taken back.` });
      onClose();
    }
  }

  return (
    <Confirm title={`Take back the change from ${formatDay(line.from!)}?`} subtitle={name} confirmLabel="Take it back" busyLabel="Taking back" cancelLabel="Keep it" busy={takeBack.isPending} onClose={onClose} onConfirm={() => void confirm()}>
      <p className="hr-body">These fields stay as they are before that day: {line.changed.map((field) => JOB_FIELD[field].toLowerCase()).join(', ')}.</p>
      {problem && <Banner tone="danger" title={problem} />}
    </Confirm>
  );
}

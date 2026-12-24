import { useState, type ReactNode } from 'react';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { cn } from '@/lib/cn';
import { formatDay } from '../data/dates';
import { Badge, Button, Card, CardTitle, LoadProblem } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { Loaded } from '../ui/page';
import type { StatusName } from '../ui/status';
import { ChangeJobDrawer } from './ChangeJobDrawer';
import { factText, JOB_FIELD, labelOf, LEAVING_KINDS } from './job-text';
import { JOB_FIELDS, type Job, type JobLine } from './job-types';
import { JoiningDayDialog, LastDayDialog, TakeBackLastDayDialog } from './LastDayDialogs';
import { useJob, useJobChoices, useTakeBackJobChange } from './use-job';

const STATE = { PAST: 'ended', CURRENT: 'current', COMING: 'upcoming' } as const satisfies Record<JobLine['state'], StatusName>;

type Open = { window: 'change' | 'last-day' | 'take-back-last-day' | 'joining-day' } | { window: 'take-back'; line: JobLine; version: number } | null;

/** The tab "Job history" of one employee: the job of today, every change with its start day, and the last day. */
export function JobHistoryTab({ employeeId, name, today }: { employeeId: string; name: string; today: string }) {
  const job = useJob(employeeId);
  const choices = useJobChoices(employeeId);
  const [open, setOpen] = useState<Open>(null);
  const close = () => setOpen(null);
  return (
    <Loaded query={job}>
      {(data) => (
        <div className="grid items-start gap-5 lg:grid-cols-[minmax(0,1fr)_380px]">
          <div className="flex min-w-0 flex-col gap-5">
            {choices.isError && <LoadProblem what="list of shops and managers" error={choices.error} onRetry={() => void choices.refetch()} />}
            <Card>
              <CardTitle action={data.canChange && <Button size="small" icon="edit" disabled={!choices.data} onClick={() => setOpen({ window: 'change' })}>Change the job</Button>}>Job history</CardTitle>
              <ol>
                {data.lines.map((line, index) => (
                  <HistoryLine key={line.from ?? 'first'} line={line} before={data.lines[index + 1]} joiningDay={data.joiningDay} onTakeBack={data.canChange ? () => setOpen({ window: 'take-back', line, version: data.version }) : undefined} />
                ))}
              </ol>
            </Card>
          </div>
          <div className="flex min-w-0 flex-col gap-5">
            <JobToday job={data} />
            <FirstAndLastDay job={data} onOpen={(window) => setOpen({ window })} />
            {data.leads.length > 0 && (
              <Card>
                <CardTitle>Reports to {name}</CardTitle>
                <ul>{data.leads.map((person) => <li key={person.id} className="hr-sub border-t border-hr-pressed px-4 py-3">{person.name}</li>)}</ul>
              </Card>
            )}
          </div>
          {open?.window === 'change' && choices.data && <ChangeJobDrawer {...{ employeeId, name, today }} job={data} choices={choices.data} onClose={close} />}
          {open?.window === 'last-day' && <LastDayDialog {...{ employeeId, name, today }} job={data} onClose={close} />}
          {open?.window === 'take-back-last-day' && <TakeBackLastDayDialog {...{ employeeId, name, today }} job={data} onClose={close} />}
          {open?.window === 'joining-day' && <JoiningDayDialog {...{ employeeId, name, today }} job={data} onClose={close} />}
          {open?.window === 'take-back' && <TakeBackChange employeeId={employeeId} line={open.line} version={open.version} onClose={close} />}
        </div>
      )}
    </Loaded>
  );
}

function HistoryLine({ line, before, joiningDay, onTakeBack }: { line: JobLine; before?: JobLine; joiningDay: string | null; onTakeBack?: () => void }) {
  const title = line.from ? `From ${formatDay(line.from)}` : joiningDay ? `Since joining, ${formatDay(joiningDay)}` : 'Since joining';
  return (
    <li className="border-t border-hr-pressed px-4 py-4">
      <div className="flex flex-wrap items-center gap-3">
        <h3 className="hr-sub-strong">{title}</h3>
        <Badge status={STATE[line.state]} />
        {line.state === 'COMING' && onTakeBack && <Button look="tertiary" size="small" className="-my-2 ml-auto" aria-label={`Take back the change from ${formatDay(line.from!)}`} onClick={onTakeBack}>Take back</Button>}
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
      {(line.reason || line.by) && (
        <p className="hr-foot mt-2 text-hr-muted">{[line.reason, line.by && `Entered by ${line.by}${line.at ? ` on ${formatDay(line.at.slice(0, 10))}` : ''}`].filter(Boolean).join('. ')}</p>
      )}
    </li>
  );
}

function Fact({ label, children, action }: { label: string; children: ReactNode; action?: ReactNode }) {
  return (
    <div className="border-t border-hr-pressed px-4 py-3">
      <dl className="flex items-start justify-between gap-4">
        <dt className="hr-sub shrink-0 text-hr-muted">{label}</dt>
        <dd className="hr-sub-strong min-w-0 break-words text-right">{children}</dd>
      </dl>
      {action && <div className="-mx-3.5 mt-1 flex flex-wrap justify-end">{action}</div>}
    </div>
  );
}

function JobToday({ job }: { job: Job }) {
  const line = job.lines.find((entry) => entry.state === 'CURRENT');
  if (!line) return null;
  return (
    <Card>
      <CardTitle>Job today</CardTitle>
      {JOB_FIELDS.map((field) => <Fact key={field} label={JOB_FIELD[field]}><span className={cn(factText(field, line) === 'Not chosen' && 'text-hr-muted')}>{factText(field, line)}</span></Fact>)}
    </Card>
  );
}

function FirstAndLastDay({ job, onOpen }: { job: Job; onOpen: (window: 'joining-day' | 'last-day' | 'take-back-last-day') => void }) {
  const { lastDay, joiningDay, canChange } = job;
  const small = (label: string, spoken: string, onClick: () => void) => <Button look="tertiary" size="small" aria-label={spoken} onClick={onClick}>{label}</Button>;
  return (
    <Card>
      <CardTitle>First and last day</CardTitle>
      <Fact label="Joining day" action={canChange && small('Change', 'Change the joining day', () => onOpen('joining-day'))}>{joiningDay ? formatDay(joiningDay) : 'None'}</Fact>
      <Fact
        label="Last day"
        action={canChange && (lastDay
          ? <>{small('Change', 'Change the last day', () => onOpen('last-day'))}{small('Take back', 'Take back the last day', () => onOpen('take-back-last-day'))}</>
          : small('Enter the last day', 'Enter the last day', () => onOpen('last-day')))}
      >
        {lastDay ? formatDay(lastDay.day) : 'None'}
      </Fact>
      {lastDay && (
        <>
          <Fact label="How the job ends">{labelOf(LEAVING_KINDS, lastDay.kind)}</Fact>
          {lastDay.reason && <Fact label="Reason">{lastDay.reason}</Fact>}
          <Fact label="Login of the phone app">
            {lastDay.loginClosedAt ? `Closed on ${formatDay(lastDay.loginClosedAt.slice(0, 10))}` : lastDay.loginSendsUntil ? `Closes after ${formatDay(lastDay.loginSendsUntil)}` : 'Open'}
          </Fact>
          {lastDay.by && <p className="hr-foot border-t border-hr-pressed px-4 py-3 text-hr-muted">Entered by {lastDay.by} on {formatDay(lastDay.at.slice(0, 10))}</p>}
        </>
      )}
    </Card>
  );
}

function TakeBackChange({ employeeId, line, version, onClose }: { employeeId: string; line: JobLine; version: number; onClose: () => void }) {
  const takeBack = useTakeBackJobChange(employeeId);
  async function confirm() {
    try {
      await takeBack.mutateAsync({ from: line.from!, version });
      showActionSuccess({ message: 'Coming change taken back' });
      onClose();
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not take back the change') });
    }
  }
  return (
    <Confirm title={`Take back the change from ${formatDay(line.from!)}?`} confirmLabel="Take it back" busyLabel="Taking back" cancelLabel="Keep it" busy={takeBack.isPending} onClose={onClose} onConfirm={() => void confirm()}>
      <p className="hr-body">These fields stay as they are before that day: {line.changed.map((field) => JOB_FIELD[field].toLowerCase()).join(', ')}.</p>
    </Confirm>
  );
}

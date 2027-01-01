import { useState } from 'react';
import { StyleSheet, View } from 'react-native';
import { DetailField } from '@/components/DetailField';
import { DetailSkeleton } from '@/components/DetailSkeleton';
import { ErrorState } from '@/components/ErrorState';
import { HrActionSheet } from '@/components/hr/HrActionSheet';
import { HrEmployeeHead, HrFactList } from '@/components/hr/HrEmployeePage';
import { HrChangeJobSheet, HrJoiningDaySheet, HrLastDaySheet, HrTakeBackLastDaySheet } from '@/components/hr/HrJobSheets';
import { HrRow } from '@/components/hr/HrLinks';
import { HrButtons, HrItem, HrLocked, HrNotUpToDate, HrSection, HrStatus, HrText } from '@/components/hr/HrParts';
import { Button, EmptyState } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrSender } from '@/hooks/use-hr-answers';
import { STAFF_CHANGED, useEmployeeJob } from '@/hooks/use-hr-employees';
import { useHrHome } from '@/hooks/use-hr-home';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { getApiErrorMessage } from '@/lib/api-error';
import { companyToday } from '@/lib/hr/clock';
import { formatDay, longDayText } from '@/lib/hr/dates';
import { OWN_JOB_NOTE, recordRights } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { employeePath } from '@/lib/hr/hr-links';
import { dayOf, enteredBy, factText, JOB_FIELD, JOB_FIELDS, jobNowTitle, labelOf, LEAVING_KINDS } from '@/lib/hr/job-text';
import type { EmployeeJob, JobLine } from '@/lib/hr/job-types';
import { LEAVE_MAY_BE_OPEN, leaverRunPath } from '@/lib/hr/payroll-format';
import { changedMeanwhile } from '@/lib/hr/save-problem';
import type { StatusName } from '@/lib/hr/status-words';
import { useAuthStore } from '@/store/authStore';
import { spacing } from '@/theme';

const STATE: Record<JobLine['state'], StatusName> = { PAST: 'ended', CURRENT: 'current', COMING: 'upcoming' };

/** The window over the page, with the job as it was when it opened. */
type JobWindow = { what: 'CHANGE' | 'LAST_DAY' | 'TAKE_BACK_LAST_DAY' | 'JOINING_DAY'; job: EmployeeJob } | { what: 'TAKE_BACK'; job: EmployeeJob; line: JobLine };
type OpenWindow = (window: JobWindow) => void;

/** The job of one person: what holds today, the first and the last day, and every change with its start day. The website's JobHistoryTab. */
export function HrJobHistory({ employee }: { employee: Employee }) {
  const query = useEmployeeJob(employee.id);
  const rights = useHrRights();
  const login = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const sender = useHrSender(STAFF_CHANGED);
  const [asking, setAsking] = useState<JobWindow | null>(null);
  const { isOwn } = recordRights(employee, rights, login);
  const { data: job } = query;
  const close = () => setAsking(null);

  async function takeBack({ job: { version }, line: { from } }: Extract<JobWindow, { what: 'TAKE_BACK' }>): Promise<{ problem: string | null } | null> {
    try {
      const sent = await sender.send([employee.id], { path: `/employees/${encodeURIComponent(employee.id)}/job/take-back`, body: { from, version } });
      return sent && { problem: null };
    } catch (error) {
      const changed = changedMeanwhile(error);
      if (!changed) throw error;
      // The window goes on with the job it was opened with, so another try would be refused too.
      return { problem: `${changed} Close this and look at the job again.` };
    }
  }

  return (
    <>
      <HrEmployeeHead employee={employee} isLink />
      {job === undefined ? (
        query.isError ? <ErrorState message={getApiErrorMessage(query.error, 'Could not load the job history.')} onRetry={() => void query.refetch()} /> : <DetailSkeleton />
      ) : job === null ? (
        <EmptyState icon="briefcase-outline" title="The job history is not switched on" message="Until it is, the job of this person is changed in their record." />
      ) : (
        <>
          <HrNotUpToDate query={query} />
          {isOwn ? <HrLocked>{OWN_JOB_NOTE}</HrLocked> : null}
          {readOnly && job.canChange ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
          <Job employee={employee} job={job} isOwn={isOwn} mayChange={job.canChange && !readOnly} busy={sender.busy} onAsk={setAsking} />
        </>
      )}
      {asking?.what === 'CHANGE' ? <HrChangeJobSheet person={employee} job={asking.job} sender={sender} onClose={close} /> : null}
      {asking?.what === 'LAST_DAY' ? <HrLastDaySheet person={employee} job={asking.job} sender={sender} onClose={close} /> : null}
      {asking?.what === 'TAKE_BACK_LAST_DAY' ? <HrTakeBackLastDaySheet person={employee} job={asking.job} sender={sender} onClose={close} /> : null}
      {asking?.what === 'JOINING_DAY' ? <HrJoiningDaySheet person={employee} job={asking.job} sender={sender} onClose={close} /> : null}
      {asking?.what === 'TAKE_BACK' ? (
        <HrActionSheet
          title={`Take back the change from ${formatDay(asking.line.from ?? '')}?`}
          about={employee.name}
          follows={[`These fields stay as they are before that day: ${asking.line.changed.map((field) => JOB_FIELD[field].toLowerCase()).join(', ')}.`]}
          label="Take it back"
          done="Coming change taken back"
          busy={sender.busy}
          save={() => takeBack(asking)}
          onClose={close}
        />
      ) : null}
    </>
  );
}

function Job({ employee, job, isOwn, mayChange, busy, onAsk }: { employee: Employee; job: EmployeeJob; isOwn: boolean; mayChange: boolean; busy: boolean; onAsk: OpenWindow }) {
  const today = companyToday();
  const { lines, leads, lastDay, joiningDay } = job;
  const now = lines.find(({ state }) => state === 'CURRENT');
  return (
    <>
      {now ? (
        <HrFactList title={jobNowTitle(job, today, employee.status === 'EXITED' || !employee.isActive)} facts={JOB_FIELDS.map((field) => [JOB_FIELD[field], factText(field, now)])}>
          {mayChange ? <HrButtons><Button label="Change the job" icon="create-outline" size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what: 'CHANGE', job })} /></HrButtons> : null}
        </HrFactList>
      ) : null}
      <FirstAndLastDay job={job} isActive={employee.status === 'ACTIVE' && employee.isActive} mayChange={mayChange} busy={busy} onAsk={onAsk} />
      {lastDay && lastDay.day <= today ? <LastPay employeeId={employee.id} isOwn={isOwn} /> : null}
      <HrSection title="Job history">
        {lines.map((line, index) => (
          <HistoryLine
            key={line.from ?? 'first'}
            line={line}
            before={lines[index + 1]}
            joiningDay={joiningDay}
            first={index === 0}
            busy={busy}
            // Only a change that has not started. Before somebody joins, that can also be the one of the joining day.
            onTakeBack={mayChange && line.from && line.from > today ? () => onAsk({ what: 'TAKE_BACK', job, line }) : undefined}
          />
        ))}
      </HrSection>
      {leads.length > 0 ? <HrSection title={`Reports to ${employee.name}`}>{leads.map(({ id, name }) => <HrRow key={id} title={name} to={employeePath(id, 'job')} />)}</HrSection> : null}
    </>
  );
}

/** `isActive`: works here and is not on notice. Everybody else can come back, also without a last day. */
function FirstAndLastDay({ job, isActive, mayChange, busy, onAsk }: { job: EmployeeJob; isActive: boolean; mayChange: boolean; busy: boolean; onAsk: OpenWindow }) {
  const { lastDay, joiningDay, hrLogin } = job;
  const button = (label: string, what: 'LAST_DAY' | 'TAKE_BACK_LAST_DAY' | 'JOINING_DAY') => <Button label={label} variant="secondary" size="sm" fullWidth={false} disabled={busy} onPress={() => onAsk({ what, job })} />;
  return (
    <HrSection title="First and last day">
      <DetailField label="Joining day" value={joiningDay ? formatDay(joiningDay) : 'None'} />
      <DetailField label="Last day" value={lastDay ? formatDay(lastDay.day) : 'None'} />
      {lastDay ? (
        <>
          <DetailField label="How the job ends" value={labelOf(LEAVING_KINDS, lastDay.kind)} />
          {lastDay.loginClosedAt || lastDay.loginSendsUntil ? (
            <DetailField label={hrLogin ? 'Login' : 'Login of the phone app'} value={lastDay.loginClosedAt ? `Closed on ${formatDay(dayOf(lastDay.loginClosedAt))}` : `Closes after ${formatDay(lastDay.loginSendsUntil ?? '')}`} />
          ) : null}
          {lastDay.reason ? <HrText>{`Reason: ${lastDay.reason}`}</HrText> : null}
          {lastDay.by ? <HrText tone="muted">{enteredBy(lastDay.by, lastDay.at)}</HrText> : null}
        </>
      ) : null}
      {mayChange ? (
        <HrButtons>
          {button('Change the joining day', 'JOINING_DAY')}
          {button(lastDay ? 'Change the last day' : 'Enter the last day', 'LAST_DAY')}
          {lastDay ? button('Take back the last day', 'TAKE_BACK_LAST_DAY') : isActive ? null : button('Set back to Active', 'TAKE_BACK_LAST_DAY')}
        </HrButtons>
      ) : null}
    </HrSection>
  );
}

/** For somebody whose last pay is open, once their last day has come. */
function LastPay({ employeeId, isOwn }: { employeeId: string; isOwn: boolean }) {
  const { holds } = useHrRights();
  const { data: home } = useHrHome(holds('payroll:read'));
  const pay = typeof home === 'object' ? home.lastPays?.find(({ id }) => id === employeeId) : undefined;
  if (!pay) return null;
  return (
    <HrSection title={pay.payOpen ? `The last pay is due on ${longDayText(pay.due)}.` : LEAVE_MAY_BE_OPEN} warning={pay.payOpen}>
      {holds('payroll:manage') && !isOwn ? <HrRow title="Start the leaver run" to={leaverRunPath(employeeId)} /> : null}
    </HrSection>
  );
}

function HistoryLine({ line, before, joiningDay, first, busy, onTakeBack }: { line: JobLine; before: JobLine | undefined; joiningDay: string | null; first: boolean; busy: boolean; onTakeBack?: () => void }) {
  const { from, state, reason, by, at } = line;
  const title = from ? `From ${formatDay(from)}` : joiningDay ? `Since joining, ${formatDay(joiningDay)}` : 'Since joining';
  // The first line has nothing before it, so it says everything that was entered.
  const fields = before ? line.changed : JOB_FIELDS.filter((field) => line[field]);
  return (
    <HrItem first={first}>
      <View style={styles.head}>
        <View style={styles.title}><HrText tone="strong">{title}</HrText></View>
        <HrStatus status={STATE[state]} />
      </View>
      {fields.map((field) => {
        const then = before ? factText(field, before) : null;
        const now = factText(field, line);
        return <HrText key={field}>{`${JOB_FIELD[field]}: ${now}${then !== null && then !== now ? `, before: ${then}` : ''}`}</HrText>;
      })}
      {reason ? <HrText>{`Reason: ${reason}`}</HrText> : null}
      {by && at ? <HrText tone="muted">{enteredBy(by, at)}</HrText> : null}
      {onTakeBack ? <HrButtons><Button label="Take back" variant="secondary" size="sm" fullWidth={false} disabled={busy} accessibilityLabel={`Take back the change from ${formatDay(from ?? '')}`} onPress={onTakeBack} /></HrButtons> : null}
    </HrItem>
  );
}

const styles = StyleSheet.create({
  head: { flexDirection: 'row', flexWrap: 'wrap', alignItems: 'center', gap: spacing.sm },
  title: { flexShrink: 1 },
});

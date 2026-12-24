import { useState } from 'react';
import { useChangeJoiningDay, useSetLastDay, useTakeBackLastDay, type EmployeeJob, type LeavingKind } from '@/hooks/use-employee-job';
import { usePayrollRuns } from '@/hooks/use-payroll';
import { useStaffLogin } from '@/hooks/use-staff-logins';
import { showActionSuccess } from '@/lib/action-feedback';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDay } from '../data/dates';
import { FIRST_EMPLOYEE_YEAR, yearProblem } from '../employees/typed-inputs';
import { Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField, TextArea } from '../ui/fields';
import { firstOpenDay, isOpenDay, joiningDayEffects, lastDayEffects, lastDayTakenBackEffects, LEAVING_KINDS } from './job-text';
import { useJobWindow, WhatHappens } from './job-window';

type DialogProps = { employeeId: string; name: string; today: string; job: EmployeeJob; onClose: () => void };

/** What the windows tell before a save besides the job itself: which months are paid, and what kind of login there is. */
function useWhatIsKnown(employeeId: string) {
  const maySeeRuns = hasPermission(useAuthStore((s) => s.user), 'payroll:read');
  const runs = usePayrollRuns(maySeeRuns);
  const login = useStaffLogin(employeeId);
  return { runs: runs.data, login: login.data?.state };
}

export function LastDayDialog({ employeeId, name, today, job: openedWith, onClose }: DialogProps) {
  const save = useSetLastDay(employeeId);
  const known = useWhatIsKnown(employeeId);
  const { job, errors, show, clear, refused, banner } = useJobWindow(employeeId, openedWith, ['day', 'kind', 'reason']);
  const old = job.lastDay;
  const [day, setDay] = useState(old?.day ?? '');
  const [kind, setKind] = useState<LeavingKind | ''>(old?.kind ?? '');
  const [reason, setReason] = useState('');
  const needsReason = Boolean(old) || kind === 'OTHER' || kind === 'DISMISSED';
  // The day that is saved already may always be confirmed. While a year is typed, the browser gives days such as in the year 2.
  const isPossible = isOpenDay(day, today) || day === old?.day;

  async function submit() {
    const fields = {
      ...(!day ? { day: 'Choose the last working day.' } : day < firstOpenDay(today) && day !== old?.day && { day: `Choose ${formatDay(firstOpenDay(today))} or later.` }),
      ...(!kind && { kind: 'Choose how the job ends.' }),
      ...(needsReason && !reason.trim() && { reason: old ? 'Write why it changes.' : 'Write what happened.' }),
    };
    show({ fields, window: '' });
    if (!kind || Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ day, kind, ...(reason.trim() && { reason: reason.trim() }), version: job.version });
      showActionSuccess({ message: 'Last day saved' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Modal
      title={old ? 'Change the last day' : 'Enter the last day'}
      subtitle={name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save last day</Button></>}
    >
      <DateField label="Last working day" value={day} onChange={(value) => { setDay(value); clear(); }} error={errors.day} />
      <SelectField label="How the job ends" placeholder="Choose one" value={kind} onChange={(value) => { setKind(value as LeavingKind); clear(); }} options={LEAVING_KINDS} error={errors.kind} />
      <TextArea label={needsReason ? 'Reason' : 'Reason, if you want to add one'} maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      {day && isPossible && <WhatHappens effects={lastDayEffects(day, { name, today, job, ...known })} />}
      {banner}
    </Modal>
  );
}

export function TakeBackLastDayDialog({ employeeId, name, today, job: openedWith, onClose }: DialogProps) {
  const save = useTakeBackLastDay(employeeId);
  const known = useWhatIsKnown(employeeId);
  const { job, errors, show, clear, refused, banner } = useJobWindow(employeeId, openedWith, ['reason']);
  const [reason, setReason] = useState('');

  async function submit() {
    if (!reason.trim()) return show({ fields: { reason: 'Write why.' }, window: '' });
    try {
      await save.mutateAsync({ reason: reason.trim(), version: job.version });
      showActionSuccess({ message: 'Last day taken back' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Modal
      title="Take back the last day?"
      subtitle={name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose}>Keep it</CancelButton><Button type="submit" busy={save.isPending && 'Taking back'}>Take it back</Button></>}
    >
      <WhatHappens effects={lastDayTakenBackEffects({ name, today, job, ...known })} />
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      {banner}
    </Modal>
  );
}

export function JoiningDayDialog({ employeeId, name, today, job: openedWith, onClose }: DialogProps) {
  const save = useChangeJoiningDay(employeeId);
  const known = useWhatIsKnown(employeeId);
  const { job, errors, show, clear, refused, banner } = useJobWindow(employeeId, openedWith, ['day', 'reason']);
  const [day, setDay] = useState(job.joiningDay ?? '');
  const [reason, setReason] = useState('');
  const wrongYear = day && day !== job.joiningDay ? yearProblem(day, FIRST_EMPLOYEE_YEAR) : '';

  async function submit() {
    const wrongDay = !day ? 'Choose the joining day.' : day === job.joiningDay ? 'This is the joining day already.' : wrongYear;
    const fields = { ...(wrongDay && { day: wrongDay }), ...(!reason.trim() && { reason: 'Write why it changes.' }) };
    show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ day, reason: reason.trim(), version: job.version });
      showActionSuccess({ message: 'Joining day changed' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Modal
      title="Change the joining day"
      subtitle={name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <DateField label="Joining day" value={day} onChange={(value) => { setDay(value); clear(); }} error={errors.day} />
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      {day && !wrongYear && <WhatHappens effects={joiningDayEffects(day, { name, today, job, ...known })} />}
      {banner}
    </Modal>
  );
}

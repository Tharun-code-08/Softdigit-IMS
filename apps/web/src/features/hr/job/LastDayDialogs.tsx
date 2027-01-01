import { useState } from 'react';
import { useChangeJoiningDay, useSetLastDay, useTakeBackLastDay, type EmployeeJob, type LeavingKind } from '@/hooks/use-employee-job';
import type { Employee } from '@/hooks/use-employees';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useAllPayrollRuns, usePayrollRuns } from '@/hooks/use-payroll';
import { useStaffLogin } from '@/hooks/use-staff-logins';
import { showActionSuccess } from '@/lib/action-feedback';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDay } from '../data/dates';
import { FIRST_EMPLOYEE_YEAR, yearProblem } from '../employees/typed-inputs';
import { Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField, TextArea } from '../ui/fields';
import { leaverDraftText } from './leaver-draft';
import { isOpenDay, joiningDayEffects, lastDayEffects, lastDayTakenBackEffects, LEAVING_KINDS } from './job-text';
import { useJobWindow, WhatHappens } from './job-window';
import { useFirstDay } from './use-first-day';

export type Person = Pick<Employee, 'id' | 'name' | 'status' | 'isActive' | 'dateOfBirth'>;
type DialogProps = { person: Person; today: string; job: EmployeeJob; onClose: () => void };

/** What the windows tell before a save besides the job itself: which months are paid, and what kind of login there is. */
function useWhatIsKnown({ id, name, isActive }: Person, today: string) {
  const maySeeRuns = hasPermission(useAuthStore((s) => s.user), 'payroll:read');
  const runs = usePayrollRuns(maySeeRuns);
  const hasNewPayroll = !!usePaySetup('', maySeeRuns).data?.firstMonth;
  const all = useAllPayrollRuns(hasNewPayroll);
  const login = useStaffLogin(id);
  const attendance = useHrSetupAvailable(true);
  return { name, today, isArchived: !isActive, runs: runs.data, login: login.data?.state, hasAttendance: attendance.data === true, allRuns: all.data };
}

export function LastDayDialog({ person, today, job: openedWith, onClose }: DialogProps) {
  const save = useSetLastDay(person.id);
  const known = useWhatIsKnown(person, today);
  const { job, errors, show, clear, refused, banner } = useJobWindow(person.id, openedWith, ['day', 'kind', 'reason']);
  const old = job.lastDay;
  const firstDay = useFirstDay(today);
  // Only what was typed is kept, so that "Reload" brings in what somebody else has saved.
  const [typedDay, setDay] = useState<string>();
  const [typedKind, setKind] = useState<LeavingKind>();
  const day = typedDay ?? old?.day ?? '';
  const kind = typedKind ?? old?.kind ?? '';
  const [reason, setReason] = useState('');
  const needsReason = Boolean(old) || kind === 'OTHER' || kind === 'DISMISSED';
  // The day that is saved already may always be confirmed. While a year is typed, the browser gives days such as in the year 2.
  const isPossible = isOpenDay(day, { firstDay, today }) || day === old?.day;

  async function submit() {
    const fields = {
      ...(!day ? { day: 'Choose the last working day.' } : day < firstDay && day !== old?.day && { day: `Choose ${formatDay(firstDay)} or later.` }),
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
      subtitle={person.name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save last day</Button></>}
    >
      <DateField label="Last working day" value={day} onChange={(value) => { setDay(value); clear(); }} error={errors.day} />
      <SelectField label="How the job ends" placeholder="Choose one" value={kind} onChange={(value) => { setKind(value as LeavingKind); clear(); }} options={LEAVING_KINDS} error={errors.kind} />
      <TextArea label={needsReason ? 'Reason' : 'Reason, if you want to add one'} maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      <WhatHappens effects={day && isPossible ? [...lastDayEffects(day, { ...known, job }), ...(day === old?.day ? [] : leaverDraftText(known.allRuns, person.id, old?.day))] : []} />
      {banner}
    </Modal>
  );
}

/** Also for somebody who is on notice or has left without a last day: the same step sets them back to Active. */
export function TakeBackLastDayDialog({ person, today, job: openedWith, onClose }: DialogProps) {
  const save = useTakeBackLastDay(person.id);
  const known = useWhatIsKnown(person, today);
  const { job, errors, show, clear, refused, banner } = useJobWindow(person.id, openedWith, ['reason']);
  const words = job.lastDay
    ? { title: 'Take back the last day?', confirm: 'Take it back', busy: 'Taking back', cancel: 'Keep it', done: 'Last day taken back' }
    : { title: `Set ${person.name} back to Active?`, confirm: 'Set back to Active', busy: 'Saving', cancel: 'Cancel', done: 'Set back to Active' };
  const [reason, setReason] = useState('');

  async function submit() {
    if (!reason.trim()) return show({ fields: { reason: 'Write why.' }, window: '' });
    try {
      await save.mutateAsync({ reason: reason.trim(), version: job.version });
      showActionSuccess({ message: words.done });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Modal
      title={words.title}
      subtitle={person.name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose}>{words.cancel}</CancelButton><Button type="submit" busy={save.isPending && words.busy}>{words.confirm}</Button></>}
    >
      <WhatHappens effects={[...lastDayTakenBackEffects({ ...known, job }), ...leaverDraftText(known.allRuns, person.id, job.lastDay?.day)]} />
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      {banner}
    </Modal>
  );
}

export function JoiningDayDialog({ person, today, job: openedWith, onClose }: DialogProps) {
  const save = useChangeJoiningDay(person.id);
  const known = useWhatIsKnown(person, today);
  const { job, errors, show, clear, refused, banner } = useJobWindow(person.id, openedWith, ['day', 'reason']);
  const [typedDay, setDay] = useState<string>();
  const day = typedDay ?? job.joiningDay ?? '';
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
      subtitle={person.name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <DateField label="Joining day" value={day} onChange={(value) => { setDay(value); clear(); }} error={errors.day} />
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      <WhatHappens effects={day && !wrongYear ? joiningDayEffects(day, { ...known, job }, person.dateOfBirth) : []} />
      {banner}
    </Modal>
  );
}

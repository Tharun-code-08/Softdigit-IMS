import { useState } from 'react';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDay } from '../data/dates';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField, TextArea } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { firstOpenDay, lastDayEffects, LEAVING_KINDS, paidMonthNote } from './job-text';
import type { Job, LeavingKind } from './job-types';
import { useChangeJoiningDay, useSetLastDay, useTakeBackLastDay } from './use-job';

type DialogProps = { employeeId: string; name: string; job: Job; today: string; onClose: () => void };

export function LastDayDialog({ employeeId, name, job, today, onClose }: DialogProps) {
  const save = useSetLastDay(employeeId);
  // The one that was opened: the data below can be loaded again meanwhile.
  const [version] = useState(job.version);
  const old = job.lastDay;
  const [day, setDay] = useState(old?.day ?? '');
  const [kind, setKind] = useState<LeavingKind | ''>(old?.kind ?? '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const needsReason = Boolean(old) || kind === 'OTHER' || kind === 'DISMISSED';

  async function submit() {
    const fields: Record<string, string> = {};
    if (!day) fields.day = 'Choose the last working day.';
    else if (day < firstOpenDay(today) && day !== old?.day) fields.day = `Choose ${formatDay(firstOpenDay(today))} or later.`;
    if (!kind) fields.kind = 'Choose how the job ends.';
    if (needsReason && !reason.trim()) fields.reason = old ? 'Write why it changes.' : 'Write what happened.';
    setProblem({ fields, window: '' });
    if (!kind || Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ version, day, kind, ...(reason.trim() && { reason: reason.trim() }) });
      showActionSuccess({ message: 'Last day saved' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['day', 'kind', 'reason']));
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
      <DateField label="Last working day" value={day} onChange={(value) => { setDay(value); setProblem(NO_PROBLEM); }} error={problem.fields.day} />
      <SelectField label="How the job ends" placeholder="Choose one" value={kind} onChange={(value) => { setKind(value as LeavingKind); setProblem(NO_PROBLEM); }} options={LEAVING_KINDS} error={problem.fields.kind} />
      <TextArea label={needsReason ? 'Reason' : 'Reason, if you want to add one'} maxLength={500} value={reason} onChange={(value) => { setReason(value); setProblem(NO_PROBLEM); }} error={problem.fields.reason} />
      {day && (
        <section aria-label="What happens" className="rounded-hr-control bg-hr-subtle px-4 py-3">
          <h3 className="hr-sub-strong">What happens</h3>
          <ul className="hr-sub mt-2 flex flex-col gap-2">
            {lastDayEffects({ name, day, today, job }).map((text) => (
              <li key={text} className="flex items-start gap-2"><HrIcon name="chevron" size={16} className="mt-0.5 shrink-0 text-hr-muted" />{text}</li>
            ))}
          </ul>
        </section>
      )}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function TakeBackLastDayDialog({ employeeId, name, job, today, onClose }: DialogProps) {
  const save = useTakeBackLastDay(employeeId);
  const [{ version, lastDay }] = useState(job);
  const paid = paidMonthNote(today, lastDay?.day);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    if (!reason.trim()) return setProblem({ fields: { reason: 'Write why.' }, window: '' });
    try {
      await save.mutateAsync({ version, reason: reason.trim() });
      showActionSuccess({ message: 'Last day taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['reason']));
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
      <p className="hr-body">{name} goes on working here. A login that was closed because of the last day opens again. Job changes that were taken back with it have to be entered again.</p>
      {paid && <Banner tone="warning" title={paid} />}
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); setProblem(NO_PROBLEM); }} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function JoiningDayDialog({ employeeId, name, job, today, onClose }: DialogProps) {
  const save = useChangeJoiningDay(employeeId);
  // The one that was opened: the data below can be loaded again meanwhile.
  const [version] = useState(job.version);
  const [day, setDay] = useState(job.joiningDay ?? '');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const paid = day && day !== job.joiningDay ? paidMonthNote(today, day, job.joiningDay) : '';

  async function submit() {
    const fields: Record<string, string> = {};
    if (!day) fields.day = 'Choose the joining day.';
    else if (day === job.joiningDay) fields.day = 'This is the joining day already.';
    if (!reason.trim()) fields.reason = 'Write why it changes.';
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ version, day, reason: reason.trim() });
      showActionSuccess({ message: 'Joining day changed' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['day', 'reason']));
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
      <DateField label="Joining day" value={day} onChange={(value) => { setDay(value); setProblem(NO_PROBLEM); }} error={problem.fields.day} />
      {paid && <Banner tone="warning" title={paid} />}
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); setProblem(NO_PROBLEM); }} error={problem.fields.reason} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

import { useRef, useState } from 'react';
import type { EmployeeRef } from '@/hooks/use-employees';
import { useCancelPermission, useChangePermission, useRecordPermission, type OverChoice, type PermissionCount, type PermissionDetail, type PermissionTimes } from '@/hooks/use-hr-permission';
import { useDecideLeave, type RecordAs } from '@/hooks/use-leave-requests';
import { showActionSuccess } from '@/lib/action-feedback';
import { requestKeyFor, type RequestKey } from '@/lib/request-key';
import { NOT_DONE } from '../attendance/ResultLines';
import { PeopleField } from '../employees/PeopleField';
import { useOpenedRecord } from '../job/opened-record';
import { InView } from '../leave/InView';
import { deciderText, REASON_HELP, RECORD_AS } from '../leave/leave-text';
import { companyToday } from '../payroll/payroll-format';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { ChoiceCards, DateField, SelectField, TextArea, TextField } from '../ui/fields';
import { countText, halfDayText, permissionText, timesText, wrongTimes } from './permission-text';

const FIELDS = ['date', 'from', 'to', 'reason'];

function TimesFields({ times: { date, from, to }, errors, onChange }: { times: PermissionTimes; errors: Record<string, string>; onChange: (patch: Partial<PermissionTimes>) => void }) {
  return (
    <>
      <DateField label="Day" value={date} onChange={(next) => onChange({ date: next })} error={errors.date} />
      <div className="grid grid-cols-2 gap-4">
        <TextField label="From" placeholder="16:00" autoComplete="off" value={from} onChange={(next) => onChange({ from: next.trim() })} error={errors.from} />
        <TextField label="To" placeholder="18:00" autoComplete="off" value={to} onChange={(next) => onChange({ to: next.trim() })} error={errors.to} />
      </div>
    </>
  );
}

/** Permission for one person, which counts at once or goes to whoever decides. The server first says what it takes, and nothing is saved before that was on screen. */
export function RecordPermissionDialog({ onClose }: { onClose: () => void }) {
  const record = useRecordPermission();
  const sent = useRef<RequestKey | null>(null);
  const [people, setPeople] = useState<EmployeeRef[]>([]);
  const [times, setTimes] = useState<PermissionTimes>({ date: companyToday(), from: '', to: '' });
  const [as, setAs] = useState<RecordAs>('RECORDED');
  const [over, setOver] = useState<OverChoice>('UNPAID');
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const [preview, setPreview] = useState<{ of: string; count: PermissionCount } | null>(null);

  const asked = { employeeId: people[0]?.id ?? '', ...times, as };
  const count = preview?.of === JSON.stringify(asked) ? preview.count : null;
  const halfDay = count?.over?.halfDay ?? null;
  const decides = halfDay && over === 'HALF_DAY_LEAVE' ? halfDay.decides : count?.decides;
  const isSent = as === 'FILED';

  async function submit() {
    const fields: Record<string, string> = {
      ...(people.length === 0 && { employeeId: 'Choose a person.' }), ...(people.length > 1 && { employeeId: 'Choose one person.' }), ...wrongTimes(times), ...(count && !reason.trim() && { reason: 'Write why.' }),
    };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      if (!count) {
        setOver('UNPAID');
        return setPreview({ of: JSON.stringify(asked), count: (await record.mutateAsync({ ...asked, preview: true })).count });
      }
      const permission = { ...asked, over: halfDay ? over : ('UNPAID' as const), reason: reason.trim() };
      sent.current = requestKeyFor(sent.current, permission);
      await record.mutateAsync({ ...permission, key: sent.current.key, preview: false });
      showActionSuccess({ message: isSent ? 'Permission sent' : 'Permission recorded' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['employeeId', ...FIELDS]));
    }
  }

  const busy = record.isPending;
  return (
    <Modal
      title="Record permission"
      subtitle="Time off inside a shift"
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" busy={busy && (count ? 'Saving' : 'Working it out')}>{!count ? 'See what it takes' : isSent ? 'Send' : 'Record'}</Button></>}
    >
      <PeopleField people={people} onChange={setPeople} state="all" error={problem.fields.employeeId} />
      <TimesFields times={times} errors={problem.fields} onChange={(patch) => setTimes((now) => ({ ...now, ...patch }))} />
      <SelectField label="What happens with it" value={as} onChange={(next) => setAs(next as RecordAs)} options={RECORD_AS} />
      <TextArea label="Reason" helper={REASON_HELP} maxLength={500} value={reason} onChange={setReason} error={problem.fields.reason} />
      {count && (
        <InView>
          <Banner tone="info" title="What it takes" message={`${countText(count)}${decides ? ` ${deciderText(decides)} decides.` : ''}`} />
          {halfDay && (
            <ChoiceCards<OverChoice>
              legend="What happens with the time above the limits"
              value={over}
              onChange={setOver}
              choices={[{ value: 'UNPAID', title: 'It is unpaid' }, { value: 'HALF_DAY_LEAVE', title: 'Take half a day of leave instead', body: halfDayText(halfDay) }]}
            />
          )}
        </InView>
      )}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

/** `read`: gives the permission of now, when somebody else has changed it since the window opened. */
type ChangeProps = { permission: PermissionDetail; read: () => Promise<{ data?: PermissionDetail; error?: unknown }>; onClose: () => void };
const aboutText = ({ person, ...permission }: PermissionDetail) => `${person.name}, ${timesText(permission)}`;

/** Another day or other times. The server first says what they take. */
export function NewTimesDialog({ permission: openedWith, read, onClose }: ChangeProps) {
  const change = useChangePermission();
  const [typed, setTyped] = useState<Partial<PermissionTimes>>({});
  const [reason, setReason] = useState('');
  const [preview, setPreview] = useState<{ of: string; count: PermissionCount } | null>(null);
  const { record, errors, show, clear, refused, banner } = useOpenedRecord(openedWith, FIELDS, read);
  const times: PermissionTimes = { date: record.date, from: record.from, to: record.to, ...typed };
  const asked = { id: record.id, version: record.version, ...times };
  const count = preview?.of === JSON.stringify(asked) ? preview.count : null;

  async function submit() {
    const fields: Record<string, string> = { ...wrongTimes(times), ...(count && !reason.trim() && { reason: 'Write why.' }) };
    show({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      if (!count) return setPreview({ of: JSON.stringify(asked), count: await change.mutateAsync({ ...asked, preview: true }) });
      await change.mutateAsync({ ...asked, reason: reason.trim(), preview: false });
      showActionSuccess({ message: 'Permission changed' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  const busy = change.isPending;
  return (
    <Modal
      title="New times"
      subtitle={aboutText(record)}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" busy={busy && (count ? 'Saving' : 'Working it out')}>{count ? 'Save the new times' : 'See what it takes'}</Button></>}
    >
      <TimesFields times={times} errors={errors} onChange={(patch) => { setTyped((now) => ({ ...now, ...patch })); clear(); }} />
      <TextArea label="Reason" helper={REASON_HELP} maxLength={500} value={reason} onChange={(next) => { setReason(next); clear(); }} error={errors.reason} />
      {count && <InView><Banner tone="info" title="What it takes" message={countText(count)} /></InView>}
      {banner}
    </Modal>
  );
}

export function CancelPermissionDialog({ permission: openedWith, read, onClose }: ChangeProps) {
  const cancel = useCancelPermission();
  const [reason, setReason] = useState('');
  const { record, errors, show, clear, refused, banner } = useOpenedRecord(openedWith, ['reason'], read);

  async function submit() {
    const fields: Record<string, string> = reason.trim() ? {} : { reason: 'Write why.' };
    show({ fields, window: '' });
    if (fields.reason) return;
    try {
      await cancel.mutateAsync({ id: record.id, version: record.version, reason: reason.trim() });
      showActionSuccess({ message: 'Permission cancelled' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }
  return (
    <Modal
      title="Cancel this permission?"
      subtitle={aboutText(record)}
      busy={cancel.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={cancel.isPending} onClick={onClose} /><Button type="submit" look="danger" busy={cancel.isPending && 'Cancelling'}>Cancel permission</Button></>}
    >
      <p className="hr-body">Then the day is worked out again without it. Another one of the month that was unpaid can be paid then.</p>
      <TextArea label="Reason" helper={REASON_HELP} maxLength={500} value={reason} onChange={(next) => { setReason(next); clear(); }} error={errors.reason} />
      {banner}
    </Modal>
  );
}

/** Yes or no to one request. The server decides nothing when it takes something else by now than this window shows. */
export function PermissionAnswerDialog({ permission, yes, onClose }: { permission: PermissionDetail; yes: boolean; onClose: () => void }) {
  const decide = useDecideLeave();
  const [written, setWritten] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const { id, count, reason, waitingFor } = permission;

  async function submit() {
    const comment = written.trim();
    const isMissing = !yes && !comment;
    setProblem(isMissing ? { fields: { comment: 'Write why.' }, window: '' } : NO_PROBLEM);
    if (isMissing) return;
    try {
      const seen = { minutes: count.minutes, unpaidMinutes: count.over?.minutes ?? 0 };
      const { results: [line] } = await decide.mutateAsync({ requests: [{ id, ...(yes && { seen }) }], decision: yes ? 'APPROVED' : 'REJECTED', comment: comment || undefined });
      if (!line?.ok) return setProblem({ fields: {}, window: line?.problem ?? NOT_DONE });
      showActionSuccess({ message: yes ? 'Permission approved' : 'Permission rejected' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['comment']));
    }
  }
  const busy = decide.isPending;
  return (
    <Modal
      title={yes ? 'Approve this permission?' : 'Reject this permission?'}
      subtitle={aboutText(permission)}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" look={yes ? 'primary' : 'danger'} busy={busy && (yes ? 'Approving' : 'Rejecting')}>{yes ? 'Approve' : 'Reject'}</Button></>}
    >
      <div className="hr-sub flex flex-col gap-2 wrap-anywhere">
        <p className="font-semibold">{permissionText(count)}</p>
        <p>{countText(count)}</p>
        <p>“{reason}”</p>
      </div>
      {waitingFor?.as === 'MANAGER' && <p className="hr-body">You decide in place of {deciderText(waitingFor)}, who is told.</p>}
      <TextArea
        label={yes ? 'Answer' : 'Reason'}
        placeholder={yes ? undefined : 'Write a reason'}
        helper={yes ? 'Not required. The person can read it.' : 'Required. The person can read it.'}
        maxLength={500}
        value={written}
        onChange={setWritten}
        error={problem.fields.comment}
      />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

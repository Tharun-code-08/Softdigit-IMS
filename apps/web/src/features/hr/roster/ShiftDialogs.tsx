import { useRef, useState } from 'react';
import { useAddShift, useChangeShiftTimes, useTakeBackShiftChange, useUpdateShift, type Shift, type ShiftVersion } from '@/hooks/use-hr-setup';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { FIRST_PAYROLL_YEAR, unfinishedInputs, yearProblem } from '../employees/typed-inputs';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Confirm, Modal } from '../ui/dialogs';
import { TextField } from '../ui/fields';
import { NO_PROBLEM, saveProblem } from './save-problem';
import { NO_TIMES, TIME_FIELDS, timesFormOf, timesOf, timesProblems } from './shift-form';
import { ShiftTimesFields } from './ShiftTimesFields';
import { comingOf, currentOf, timesText } from './shift-text';

const NAME_MISSING = 'Enter a name.';

export function AddShiftDialog({ onClose }: { onClose: () => void }) {
  const add = useAddShift();
  const [name, setName] = useState('');
  const [times, setTimes] = useState(NO_TIMES);
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    const fields = { ...(name.trim() ? {} : { name: NAME_MISSING }), ...timesProblems(times) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await add.mutateAsync({ name: name.trim(), ...timesOf(times) });
      showActionSuccess({ message: 'Shift added' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['name', ...TIME_FIELDS]));
    }
  }

  return (
    <Modal
      title="Add shift"
      subtitle="Used by every shop"
      busy={add.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={add.isPending} onClick={onClose} /><Button type="submit" busy={add.isPending && 'Saving'}>Add shift</Button></>}
    >
      <TextField label="Name" placeholder="Enter a name" autoComplete="off" value={name} onChange={setName} error={problem.fields.name} />
      <ShiftTimesFields form={times} errors={problem.fields} onChange={(patch) => setTimes((now) => ({ ...now, ...patch }))} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function RenameShiftDialog({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const update = useUpdateShift();
  const [name, setName] = useState(shift.name);
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(name.trim() ? NO_PROBLEM : { fields: { name: NAME_MISSING }, window: '' });
    if (!name.trim()) return;
    try {
      await update.mutateAsync({ id: shift.id, name: name.trim() });
      showActionSuccess({ message: 'Shift saved' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['name']));
    }
  }

  return (
    <Modal
      title="Edit shift"
      subtitle="To change the hours, use “Change the times”."
      busy={update.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={update.isPending} onClick={onClose} /><Button type="submit" busy={update.isPending && 'Saving'}>Save</Button></>}
    >
      <TextField label="Name" placeholder="Enter a name" autoComplete="off" value={name} onChange={setName} error={problem.fields.name} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

/** What happens to the changes that are already set when another one is saved for `day`. */
function otherChangesText(coming: ShiftVersion[], day: string) {
  const sameDay = coming.find((version) => version.validFrom === day);
  if (sameDay) return `This replaces the change already set for ${formatDate(day)}: ${timesText(sameDay)}.`;
  return `Already set: ${coming.map((version) => `from ${formatDate(version.validFrom!)} ${timesText(version)}`).join(', ')}. That stays.`;
}

export function ChangeTimesDialog({ shift, onClose }: { shift: Shift; onClose: () => void }) {
  const change = useChangeShiftTimes();
  const [times, setTimes] = useState(() => timesFormOf(currentOf(shift)));
  const [validFrom, setValidFrom] = useState('');
  const [problem, setProblem] = useState(NO_PROBLEM);
  const dayBox = useRef<HTMLDivElement>(null);
  const coming = comingOf(shift);

  async function submit() {
    const dayProblem = validFrom ? yearProblem(validFrom, FIRST_PAYROLL_YEAR) : 'Choose the first day with the new times.';
    const fields = { ...timesProblems(times), ...(dayProblem && { validFrom: dayProblem }), ...unfinishedInputs(dayBox.current) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      await change.mutateAsync({ id: shift.id, ...timesOf(times), validFrom });
      showActionSuccess({ message: `New times from ${formatDate(validFrom)}` });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, ['validFrom', ...TIME_FIELDS]));
    }
  }

  return (
    <Modal
      title={`Change the times of ${shift.name}`}
      subtitle={`Now ${timesText(currentOf(shift))}`}
      busy={change.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={change.isPending} onClick={onClose} /><Button type="submit" busy={change.isPending && 'Saving'}>Save the new times</Button></>}
    >
      <div ref={dayBox}><TextField label="From which day" name="validFrom" type="date" value={validFrom} onChange={setValidFrom} helper="Days before keep the old times." error={problem.fields.validFrom} /></div>
      {coming.length > 0 && <Note icon="info">{otherChangesText(coming, validFrom)}</Note>}
      <ShiftTimesFields form={times} errors={problem.fields} onChange={(patch) => setTimes((now) => ({ ...now, ...patch }))} />
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

export function TakeBackDialog({ shift, version, onClose }: { shift: Shift; version: ShiftVersion; onClose: () => void }) {
  const takeBack = useTakeBackShiftChange();
  const [problem, setProblem] = useState(NO_PROBLEM);

  async function submit() {
    setProblem(NO_PROBLEM);
    try {
      await takeBack.mutateAsync({ id: shift.id, versionId: version.id });
      showActionSuccess({ message: 'Change taken back' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, []));
    }
  }

  return (
    <Confirm
      title="Take back this change?"
      subtitle={shift.name}
      confirmLabel="Take back"
      busyLabel="Taking back"
      cancelLabel="Go back"
      danger
      busy={takeBack.isPending}
      onClose={onClose}
      onConfirm={() => void submit()}
    >
      <p className="hr-body">From {formatDate(version.validFrom!)} the shift was to be {timesText(version)}. Without this change it keeps the times it has before that day.</p>
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Confirm>
  );
}

import { useState } from 'react';
import { useHr, useHrSave } from '../api/hooks';
import { formatDay, isTime, minutesOf } from '../data/dates';
import { useMe } from '../me';
import { Banner, Button } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { DateField, SelectField, TextArea, TextField } from '../ui/fields';

/** `employeeId` is empty when the dialog is opened from the page, so the person is chosen here. */
export function EnterByHandDialog({ employeeId, date, onClose }: { employeeId: string; date: string; onClose: () => void }) {
  const { today } = useMe();
  const employees = useHr('employees');
  const shifts = useHr('shifts');
  const save = useHrSave('enterByHand', { done: 'Attendance saved' });
  const [form, setForm] = useState({ employeeId, date, from: '09:00', to: '18:00', reason: '' });
  const [checked, setChecked] = useState({ times: true, reason: false });
  const set = (patch: Partial<typeof form>) => { save.reset(); setForm((now) => ({ ...now, ...patch })); };

  const person = employees.data?.find((employee) => employee.id === form.employeeId);
  const shift = shifts.data?.find((item) => item.id === person?.shiftId);
  const overnight = Boolean(shift && shift.ends < shift.starts);
  const errors = {
    from: isTime(form.from) ? null : 'Enter a time like 09:00.',
    to: !isTime(form.to) ? 'Enter a time like 18:00.' : isTime(form.from) && !overnight && minutesOf(form.to) <= minutesOf(form.from) ? `Choose a time after ${form.from}.` : null,
    reason: form.reason.trim() ? null : 'Write why this is being entered by hand.',
  };
  const shown = { from: checked.times ? errors.from : null, to: checked.times ? errors.to : null, reason: checked.reason ? errors.reason : null };
  const submit = () => {
    setChecked({ times: true, reason: true });
    if (!errors.from && !errors.to && !errors.reason && person) save.mutate(form, { onSuccess: onClose });
  };

  return (
    <Modal
      title="Enter attendance by hand"
      subtitle={person && employeeId ? `${person.name}, ${formatDay(form.date)}` : 'Choose the person and the day'}
      busy={save.busy}
      onClose={onClose}
      onSubmit={submit}
      footer={(
        <>
          <CancelButton busy={save.busy} onClick={onClose} />
          <Button type="submit" busy={save.busy && 'Saving'} disabled={Boolean(shown.from || shown.to || shown.reason) || !person}>Save</Button>
        </>
      )}
    >
      <Banner tone="info" title="The record will show it was entered by HR" message="The app’s own punches for the day stay on record." />
      {!employeeId && (
        <div className="grid grid-cols-2 gap-4">
          <SelectField label="Employee" placeholder="Choose a person" value={form.employeeId} onChange={(value) => set({ employeeId: value })} options={(employees.data ?? []).map((item) => ({ value: item.id, label: item.name }))} />
          <DateField label="Day" value={form.date} onChange={(value) => set({ date: value > today ? today : value })} error={save.fieldError('date')} />
        </div>
      )}
      <div className="grid grid-cols-2 gap-4">
        <TextField label="Check-in time" trailing="clock" inputMode="numeric" placeholder="09:00" value={form.from} onChange={(from) => set({ from })} error={shown.from} />
        <TextField label="Check-out time" trailing="clock" inputMode="numeric" placeholder="18:00" value={form.to} onChange={(to) => set({ to })} error={shown.to} />
      </div>
      <TextArea
        label="Reason"
        placeholder="Write a reason"
        helper="Required. The employee and their manager can read this."
        value={form.reason}
        onChange={(reason) => set({ reason })}
        onBlur={(event) => { if (!(event.relatedTarget as HTMLElement | null)?.closest('button')) setChecked((now) => ({ ...now, reason: true })); }}
        error={shown.reason}
      />
    </Modal>
  );
}

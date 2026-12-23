import { useRef, useState } from 'react';
import { useShifts, type Shift } from '@/hooks/use-hr-setup';
import type { EmployeeRef } from '@/hooks/use-employees';
import { useChangeRosterDays, useSetUsualShift, type DayChange, type RosterRow, type RosterSaved } from '@/hooks/use-roster';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDate } from '../data/dates';
import { EmployeePicker, employeeLabel } from '../employees/EmployeePicker';
import { unfinishedInputs } from '../employees/typed-inputs';
import { companyToday, people as peopleText } from '../payroll/payroll-format';
import { Banner, Button, LoadProblem, Note } from '../ui/basics';
import { CancelButton, Modal } from '../ui/dialogs';
import { Checkbox, ChoiceCards, Field, SelectField, TextArea, TextField } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { assignProblems, dateProblems, fieldsOf, givesShift, type AssignForm, type AssignStart } from './assign-form';
import { HINT_TEXT, someDaysHints, usualShiftHints } from './roster-hints';
import { FROM_MONDAY, otherUsualText, WEEKDAYS } from './roster-text';
import { NO_PROBLEM, saveProblem } from './save-problem';
import { currentOf, timesText } from './shift-text';

const WHAT: { value: AssignForm['what']; title: string; body: string }[] = [
  { value: 'usual', title: 'Usual shift, from a day on', body: 'It holds until the next change.' },
  { value: 'days', title: 'Only some days', body: 'The usual shift stays for all other days.' },
];
const CHANGES: { value: DayChange; label: string }[] = [
  { value: 'SHIFT', label: 'Another shift' },
  { value: 'OFF', label: 'Day off' },
  { value: 'USUAL', label: 'Back to the usual shift' },
];

/** `rows` is what the page has loaded: what is known about the people who are chosen. */
export function AssignDialog({ start, rows, onClose }: { start: AssignStart; rows: RosterRow[]; onClose: () => void }) {
  const shifts = useShifts();
  const setUsual = useSetUsualShift();
  const changeDays = useChangeRosterDays();
  const busy = setUsual.isPending || changeDays.isPending;
  const [form, setForm] = useState(start.form);
  const [problem, setProblem] = useState(NO_PROBLEM);
  // Around midnight the server can already have the next day, and then asks for a reason this window did not.
  const [reasonAsked, setReasonAsked] = useState(false);
  const [saved, setSaved] = useState<RosterSaved | null>(null);
  const dates = useRef<HTMLDivElement>(null);

  const today = companyToday();
  const set = (patch: Partial<AssignForm>) => setForm((now) => ({ ...now, ...patch }));
  const usual = form.what === 'usual';
  // While a year is typed the browser already gives dates, such as in the year 2.
  const wrongDates = dateProblems(form);
  const from = wrongDates.from ? '' : form.from;
  const needsReason = reasonAsked || (from !== '' && from < today);
  const inUse = (shifts.data ?? []).filter((shift) => !shift.archived);
  // A day of the past may have a shift that is archived by now. It cannot be given again.
  const shift = inUse.find((one) => one.id === (form.shiftId || start.shiftFor[form.what]));
  const known = form.people.map((person) => rows.find((row) => row.employeeId === person.id));
  const others = usual && known.length === 1 && known[0] ? otherUsualText(known[0], from) : '';

  function hints() {
    if (usual) return usualShiftHints(shift, form.weeklyOffs, from > today ? from : today);
    if (form.change !== 'SHIFT' || !shift || Object.keys(wrongDates).length > 0) return [];
    // A hint that holds for one of the people shows.
    const weeks = known.length > 0 ? known.map((row) => row?.days ?? []) : [[]];
    return [...new Set(weeks.flatMap((around) => someDaysHints({ shift, from: form.from, to: form.to, around, shifts: shifts.data ?? [] })))];
  }

  function save() {
    const { people, weeklyOffs, to, change, reason } = form;
    const shiftId = shift?.id ?? '';
    const employeeIds = people.map((person) => person.id);
    const why = needsReason && { reason: reason.trim() };
    if (usual) return setUsual.mutateAsync({ employeeIds, shiftId, weeklyOffs, from: form.from, ...why });
    return changeDays.mutateAsync({ employeeIds, from: form.from, to, change, ...(change === 'SHIFT' && { shiftId }), ...why });
  }

  async function submit() {
    const fields = { ...assignProblems(form, { hasShift: Boolean(shift), needsReason }), ...unfinishedInputs(dates.current) };
    setProblem({ fields, window: '' });
    if (Object.keys(fields).length > 0) return;
    try {
      const answer = await save();
      if (answer.left.length > 0) return setSaved(answer);
      showActionSuccess({ message: usual ? `Usual shift set from ${formatDate(form.from)}` : 'Roster changed' });
      onClose();
    } catch (err: unknown) {
      const refused = saveProblem(err, fieldsOf(form));
      if (refused.fields.reason) setReasonAsked(true);
      setProblem(refused);
    }
  }

  if (saved) {
    return (
      <Modal title={saved.people > 0 ? `Saved for ${peopleText(saved.people)}` : 'Nothing was changed'} onClose={onClose} footer={<Button onClick={onClose}>Done</Button>}>
        <LeftOut people={saved.left} />
      </Modal>
    );
  }

  const errors = problem.fields;
  const found = hints();
  return (
    <Modal
      title="Assign shifts"
      subtitle={start.about}
      busy={busy}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={busy} onClick={onClose} /><Button type="submit" busy={busy && 'Assigning'}>Assign</Button></>}
    >
      <ChoiceCards legend="What to assign" hideLegend value={form.what} onChange={(what) => { set({ what }); setProblem(NO_PROBLEM); }} choices={WHAT} />
      <PeopleField people={form.people} onChange={(people) => set({ people })} error={errors.employeeIds} />
      {!usual && <SelectField label="On these days" value={form.change} onChange={(change) => set({ change: change as DayChange })} options={CHANGES} error={errors.change} />}
      {givesShift(form) && (shifts.isLoadingError
        ? <LoadProblem what="list of shifts" error={shifts.error} onRetry={() => void shifts.refetch()} />
        : <ShiftField shifts={inUse} loaded={Boolean(shifts.data)} value={shift?.id ?? ''} onChange={(shiftId) => set({ shiftId })} error={errors.shiftId} />)}
      <div ref={dates} className={usual ? undefined : 'grid grid-cols-2 gap-4'}>
        <TextField label={usual ? 'From which day' : 'From'} name="from" type="date" value={form.from} onChange={(day) => set({ from: day })} helper={usual ? 'Days before keep what they have.' : undefined} error={errors.from} />
        {!usual && <TextField label="To" name="to" type="date" value={form.to} onChange={(to) => set({ to })} error={errors.to} />}
      </div>
      {others && <Note icon="info">{others}</Note>}
      {usual && <WeeklyOffsField chosen={form.weeklyOffs} onChange={(weeklyOffs) => set({ weeklyOffs })} error={errors.weeklyOffs} />}
      {found.length > 0 && <Banner tone="warning" title="Over the legal limits. You can still save it." message={found.map((hint) => <span key={hint} className="block">{HINT_TEXT[hint]}</span>)} />}
      {needsReason && <TextArea label="Reason" helper="The first day is in the past, so days that are over change. The reason stands in the change history." value={form.reason} onChange={(reason) => set({ reason })} error={errors.reason} />}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Modal>
  );
}

function PeopleField({ people, onChange, error }: { people: EmployeeRef[]; onChange: (people: EmployeeRef[]) => void; error?: string }) {
  const add = (person: EmployeeRef | null) => { if (person && !people.some((one) => one.id === person.id)) onChange([...people, person]); };
  return (
    <>
      <Field label="People" helper="Search for one after the other." error={error}>
        {(control) => <EmployeePicker {...control} value={null} onChange={add} />}
      </Field>
      {people.length > 0 && (
        <ul aria-label="Chosen people" className="flex max-h-60 shrink-0 flex-wrap gap-2 overflow-y-auto">
          {people.map((person) => (
            <li key={person.id}>
              <button type="button" aria-label={`Take out ${employeeLabel(person)}`} onClick={() => onChange(people.filter((one) => one.id !== person.id))} className="hr-foot-strong inline-flex h-8 items-center gap-1.5 rounded-full bg-hr-accent-subtle px-3 text-hr-accent hover:bg-hr-accent-line">
                {employeeLabel(person)}<HrIcon name="close" size={14} />
              </button>
            </li>
          ))}
        </ul>
      )}
    </>
  );
}

function ShiftField({ shifts, loaded, ...field }: { shifts: Shift[]; loaded: boolean; value: string; onChange: (id: string) => void; error?: string }) {
  return (
    <SelectField
      label="Shift"
      placeholder="Choose a shift"
      options={shifts.map((shift) => ({ value: shift.id, label: `${shift.name}, ${timesText(currentOf(shift))}` }))}
      helper={loaded && shifts.length === 0 ? 'There is no shift yet. Add one under Shifts first.' : undefined}
      {...field}
    />
  );
}

function WeeklyOffsField({ chosen, onChange, error }: { chosen: number[]; onChange: (days: number[]) => void; error?: string }) {
  const toggle = (day: number, on: boolean) => onChange(on ? [...chosen, day].sort() : chosen.filter((one) => one !== day));
  return (
    <div role="group" aria-label="Weekly days off" className="flex flex-col gap-3">
      <span className="hr-foot-strong">Weekly days off</span>
      <div className="flex flex-wrap gap-3">
        {FROM_MONDAY.map((day) => <Checkbox key={day} showLabel label={WEEKDAYS[day]} checked={chosen.includes(day)} onChange={(on) => toggle(day, on)} />)}
      </div>
      {error && <p role="alert" className="hr-foot text-hr-danger">{error}</p>}
    </div>
  );
}

function LeftOut({ people }: { people: RosterSaved['left'] }) {
  return (
    <>
      <Banner tone="warning" title={`Left out: ${peopleText(people.length)}`} message="Nothing was changed for them, because they do not work here on these days." />
      <ul aria-label="People left out" className="hr-body max-h-60 shrink-0 overflow-y-auto">{people.map((person) => <li key={person.employeeId}>{person.name}</li>)}</ul>
    </>
  );
}

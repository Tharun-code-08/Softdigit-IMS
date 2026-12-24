import { useState } from 'react';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDay } from '../data/dates';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { NO_PROBLEM, saveProblem } from '../roster/save-problem';
import { Banner, Button, Note } from '../ui/basics';
import { CancelButton, Drawer } from '../ui/dialogs';
import { Checkbox, DateField, SelectField, TextArea, TextField } from '../ui/fields';
import { firstOpenDay, LEGAL_GROUPS } from './job-text';
import type { EmploymentType, Job, JobChange, JobChoices, JobFacts, LegalGroup, Ref } from './job-types';
import { useChangeJob } from './use-job';

const NONE = 'none';
const FIELDS = ['from', 'reason', 'shopId', 'departmentId', 'designation', 'managerId', 'employmentType', 'legalGroup', 'apprentice'];
type Values = Required<Omit<JobChange, 'version' | 'from' | 'reason'>>;

const valuesOf = (facts: JobFacts): Values => ({
  shopId: facts.shop?.id ?? null, departmentId: facts.department?.id ?? null, designation: facts.designation ?? '', managerId: facts.manager?.id ?? null,
  employmentType: facts.employmentType, legalGroup: facts.legalGroup, apprentice: facts.apprentice,
});
const options = (list: Ref[], none: string) => [{ value: NONE, label: none }, ...list.map(({ id, name }) => ({ value: id, label: name }))];
/** Somebody who has left, or a shop that is closed, is not offered any more but can still stand in the job. */
const withCurrent = <T extends Ref>(list: T[], current: Ref | null) => (current && !list.some((entry) => entry.id === current.id) ? [...list, current] : list);

/** One change of the job: a start day, a reason, and only the fields that become different. */
export function ChangeJobDrawer({ employeeId, name, job, choices, today, onClose }: { employeeId: string; name: string; job: Job; choices: JobChoices; today: string; onClose: () => void }) {
  const save = useChangeJob(employeeId);
  // The one that was opened: the data below can be loaded again meanwhile.
  const [version] = useState(job.version);
  const [from, setFrom] = useState(today);
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState<Partial<Values>>({});
  const [problem, setProblem] = useState(NO_PROBLEM);

  // What holds on the chosen day, so another day starts from other values. Lines come newest first.
  const before = job.lines.find((line) => !line.from || line.from <= from) ?? job.lines[job.lines.length - 1];
  const start = valuesOf(before);
  const values = { ...start, ...typed };
  const set = (patch: Partial<Values>) => { setTyped((now) => ({ ...now, ...patch })); setProblem(NO_PROBLEM); };
  const changed = Object.fromEntries(Object.entries(typed)
    .map(([field, value]) => [field, typeof value === 'string' ? value.trim() : value])
    .filter(([field, value]) => value !== start[field as keyof Values])) as Partial<Values>;
  const later = job.lines.filter((line) => line.from && line.from > from).map((line) => formatDay(line.from!)).reverse();

  async function submit() {
    const fields: Record<string, string> = {};
    if (from < firstOpenDay(today)) fields.from = `Choose ${formatDay(firstOpenDay(today))} or later.`;
    if (!reason.trim()) fields.reason = 'Write why. The reason stands in the job history.';
    const nothing = Object.keys(changed).length === 0 ? 'Change at least one field.' : '';
    setProblem({ fields, window: nothing });
    if (nothing || Object.keys(fields).length > 0) return;
    try {
      const { designation, ...rest } = changed;
      await save.mutateAsync({ version, ...rest, ...(designation !== undefined && { designation: designation || null }), from, reason: reason.trim() });
      showActionSuccess({ message: 'Job changed' });
      onClose();
    } catch (err: unknown) {
      setProblem(saveProblem(err, FIELDS));
    }
  }

  const pick = (label: string, field: 'shopId' | 'departmentId' | 'managerId', list: Ref[], none: string) => (
    <SelectField label={label} value={values[field] ?? NONE} onChange={(value) => set({ [field]: value === NONE ? null : value })} options={options(list, none)} error={problem.fields[field]} />
  );
  return (
    <Drawer
      title="Change the job"
      subtitle={name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <DateField label="From which day" value={from} onChange={(day) => { setFrom(day); setProblem(NO_PROBLEM); }} helper="A day in the future waits until then." error={problem.fields.from} />
      {pick('Shop', 'shopId', withCurrent(choices.shops, before.shop), 'No shop')}
      {pick('Department', 'departmentId', withCurrent(choices.departments, before.department), 'No department')}
      <TextField label="Designation" maxLength={100} value={values.designation ?? ''} onChange={(designation) => set({ designation })} error={problem.fields.designation} />
      {pick('Reports to', 'managerId', withCurrent(choices.managers, before.manager), 'Nobody')}
      <SelectField label="Employment type" value={values.employmentType} onChange={(value) => set({ employmentType: value as EmploymentType })} options={EMPLOYMENT_TYPES} error={problem.fields.employmentType} />
      <SelectField
        label="Legal group"
        helper="Working hours, leave and the pay day depend on it. Ask your labour consultant when you are not sure."
        value={values.legalGroup ?? NONE}
        onChange={(value) => set({ legalGroup: value === NONE ? null : (value as LegalGroup) })}
        options={[{ value: NONE, label: 'Not chosen' }, ...LEGAL_GROUPS]}
        error={problem.fields.legalGroup}
      />
      <Checkbox showLabel label="Apprentice" checked={values.apprentice} onChange={(apprentice) => set({ apprentice })} />
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); setProblem(NO_PROBLEM); }} error={problem.fields.reason} />
      {changed.shopId !== undefined && from < today && (
        <Banner tone="warning" title={`The shop changes from ${formatDay(from)} on.`} message="Holidays and attendance of those days follow the new shop." />
      )}
      {later.length > 0 && <Note icon="info">A change from {later.join(' and from ')} is already entered. It keeps what it changed itself, and takes the rest from this one.</Note>}
      {problem.window && <Banner tone="danger" title={problem.window} />}
    </Drawer>
  );
}

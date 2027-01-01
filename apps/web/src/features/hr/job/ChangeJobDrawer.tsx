import { useState } from 'react';
import { useChangeJob, type EmployeeJob, type EmploymentType, type JobChange, type JobFacts, type JobRef, type LegalGroup } from '@/hooks/use-employee-job';
import { useEmployeeDepartments, useEmployeeShops, type EmployeeRef } from '@/hooks/use-employees';
import { showActionSuccess } from '@/lib/action-feedback';
import { formatDay } from '../data/dates';
import { EMPLOYMENT_TYPES } from '../employees/employee-status';
import { EmployeePicker } from '../employees/EmployeePicker';
import { Banner, Button, LoadProblem, Note } from '../ui/basics';
import { CancelButton, Drawer } from '../ui/dialogs';
import { Checkbox, DateField, Field, SelectField, TextArea, TextField } from '../ui/fields';
import { LEGAL_GROUPS, personsDay } from './job-text';
import { useJobWindow } from './job-window';
import { useFirstDay } from './use-first-day';

const NONE = 'none';
const FIELDS = ['from', 'reason', 'shopId', 'departmentId', 'designation', 'managerId', 'employmentType', 'legalGroup'];

type Values = {
  shopId: string | null;
  departmentId: string | null;
  designation: string;
  /** Whole, so that the picker can show the name. */
  manager: EmployeeRef | null;
  employmentType: EmploymentType;
  legalGroup: LegalGroup | null;
  apprentice: boolean;
};
type Changes = Omit<JobChange, 'from' | 'reason'>;

const valuesOf = ({ shop, department, designation, manager, employmentType, legalGroup, apprentice }: JobFacts): Values =>
  ({ shopId: shop?.id ?? null, departmentId: department?.id ?? null, designation: (designation ?? '').trim(), manager, employmentType, legalGroup, apprentice });

/** Only what is different now, under the names of the server. */
function changesOf(before: Values, { designation, manager, ...others }: Values): Changes {
  const changed = (Object.keys(others) as (keyof typeof others)[]).filter((field) => others[field] !== before[field]);
  return {
    ...Object.fromEntries(changed.map((field) => [field, others[field]])),
    ...(designation.trim() !== before.designation && { designation: designation.trim() || null }),
    ...(manager?.id !== before.manager?.id && { managerId: manager?.id ?? null }),
  };
}

/** A shop that is closed or a department in the archive is not offered any more, but it can still stand in the job. */
const optionsOf = (list: JobRef[], current: JobRef | null, none: string) =>
  [{ value: NONE, label: none }, ...[...list, ...(current && !list.some(({ id }) => id === current.id) ? [current] : [])].map(({ id, name }) => ({ value: id, label: name }))];

/** One change of the job: a start day, a reason, and only the fields that become different. */
export function ChangeJobDrawer({ employeeId, name, today, job: openedWith, onClose }: { employeeId: string; name: string; today: string; job: EmployeeJob; onClose: () => void }) {
  const save = useChangeJob(employeeId);
  const shops = useEmployeeShops();
  const departments = useEmployeeDepartments();
  const { job, errors, show, clear, refused, banner } = useJobWindow(employeeId, openedWith, FIELDS);
  const firstDay = useFirstDay(today);
  const [typedFrom, setFrom] = useState<string>();
  const from = typedFrom ?? personsDay(job, today);
  const [reason, setReason] = useState('');
  const [typed, setTyped] = useState<Partial<Values>>({});

  // What holds on the chosen day, so another day starts from other values. Lines come newest first.
  const before = job.lines.find((line) => !line.from || line.from <= from) ?? job.lines[job.lines.length - 1];
  const values = { ...valuesOf(before), ...typed };
  const changes = changesOf(valuesOf(before), values);
  const later = job.lines.flatMap((line) => (line.from && line.from > from ? [formatDay(line.from)] : [])).reverse();
  const set = (patch: Partial<Values>) => { setTyped((now) => ({ ...now, ...patch })); clear(); };

  async function submit() {
    const fields = {
      ...(from < firstDay && { from: `Choose ${formatDay(firstDay)} or later.` }),
      ...(!reason.trim() && { reason: 'Write why. The reason stands in the job history.' }),
    };
    const nothing = Object.keys(changes).length === 0 ? 'Change at least one field.' : '';
    show({ fields, window: nothing });
    if (nothing || Object.keys(fields).length > 0) return;
    try {
      await save.mutateAsync({ ...changes, from, reason: reason.trim(), version: job.version });
      showActionSuccess({ message: 'Job changed' });
      onClose();
    } catch (err: unknown) {
      refused(err);
    }
  }

  return (
    <Drawer
      title="Change the job"
      subtitle={name}
      busy={save.isPending}
      onClose={onClose}
      onSubmit={() => void submit()}
      footer={<><CancelButton busy={save.isPending} onClick={onClose} /><Button type="submit" busy={save.isPending && 'Saving'}>Save</Button></>}
    >
      <DateField label="From which day" value={from} onChange={(day) => { setFrom(day); clear(); }} helper="A day in the future waits until then." error={errors.from} />
      <SelectField label="Shop" value={values.shopId ?? NONE} onChange={(id) => set({ shopId: id === NONE ? null : id })} options={optionsOf((shops.data ?? []).map(({ id, shopName }) => ({ id, name: shopName })), before.shop, 'No shop')} error={errors.shopId} />
      {shops.isLoadingError && <LoadProblem what="list of shops" error={shops.error} onRetry={() => void shops.refetch()} />}
      <SelectField
        label="Department"
        value={values.departmentId ?? NONE}
        onChange={(id) => set({ departmentId: id === NONE ? null : id })}
        options={optionsOf((departments.data ?? []).filter(({ isActive }) => isActive), before.department, 'No department')}
        error={errors.departmentId}
      />
      {departments.isLoadingError && <LoadProblem what="list of departments" error={departments.error} onRetry={() => void departments.refetch()} />}
      <TextField label="Designation" maxLength={100} value={values.designation} onChange={(designation) => set({ designation })} error={errors.designation} />
      <Field label="Reports to" error={errors.managerId}>
        {(control) => <EmployeePicker {...control} value={values.manager} onChange={(manager) => set({ manager })} excludeId={employeeId} noneLabel="Nobody" />}
      </Field>
      <SelectField label="Employment type" value={values.employmentType} onChange={(value) => set({ employmentType: value as EmploymentType })} options={EMPLOYMENT_TYPES} error={errors.employmentType} />
      <SelectField
        label="Legal group"
        helper="Working hours, leave and the pay day depend on it. Ask your labour consultant when you are not sure."
        value={values.legalGroup ?? NONE}
        onChange={(value) => set({ legalGroup: value === NONE ? null : (value as LegalGroup) })}
        options={[{ value: NONE, label: 'Not chosen' }, ...LEGAL_GROUPS]}
        error={errors.legalGroup}
      />
      <Checkbox showLabel label="Apprentice" checked={values.apprentice} onChange={(apprentice) => set({ apprentice })} />
      <TextArea label="Reason" maxLength={500} value={reason} onChange={(value) => { setReason(value); clear(); }} error={errors.reason} />
      {changes.shopId !== undefined && from < today && (
        <Banner tone="warning" title={`The shop changes from ${formatDay(from)} on.`} message="Holidays and attendance of those days follow the new shop." />
      )}
      {later.length > 0 && <Note icon="info">A change from {later.join(' and from ')} is already entered. It keeps what it changed itself, and takes the rest from this one.</Note>}
      {banner}
    </Drawer>
  );
}

import { HrDateField, HrReasonField, HrTextField, HrYesNoField } from '@/components/hr/HrFields';
import { HrFormSheet } from '@/components/hr/HrForm';
import { HrPersonField } from '@/components/hr/HrPeople';
import { HrSheetText } from '@/components/hr/HrSheet';
import { HrShopField } from '@/components/hr/HrShopField';
import { HrWhatHappens } from '@/components/hr/HrWhatHappens';
import { SelectField } from '@/components/SelectField';
import { StaleNotice } from '@/components/StaleNotice';
import { showToast } from '@/components/Toast';
import type { HrSender } from '@/hooks/use-hr-answers';
import { useHrFirstDay } from '@/hooks/use-hr-attendance';
import { useKnownOfJob } from '@/hooks/use-hr-employee-facts';
import { readJob, useDepartments } from '@/hooks/use-hr-employees';
import { useHrForm } from '@/hooks/use-hr-form';
import { NotSentError } from '@/lib/errors';
import { companyToday } from '@/lib/hr/clock';
import { formatDay } from '@/lib/hr/dates';
import { departmentOptions } from '@/lib/hr/employee-choices';
import { EMPLOYMENT_TYPES } from '@/lib/hr/employee-status';
import type { Employee, EmploymentType } from '@/lib/hr/employee-types';
import {
  jobChanges, jobFormOf, jobProblems, joiningDayProblems, laterChanges, lastDayFormOf, lastDayNeedsReason, lastDayProblems, lineOn, shownJob, type JobForm, type JoiningDayForm, type LastDayForm,
} from '@/lib/hr/job-form';
import { isOpenDay, joiningDayEffects, lastDayEffects, lastDayTakenBackEffects, lastOpenDay, leaverDraftText, LEAVING_KINDS, LEGAL_GROUPS } from '@/lib/hr/job-text';
import type { EmployeeJob, LeavingKind, LegalGroup } from '@/lib/hr/job-types';
import { STILL_SENDING } from '@/lib/hr/save-problem';

/** The windows that change a job. Each works on the job it was opened with and sends the version of that one. The website's features/hr/job. */

type Props = { person: Employee; job: EmployeeJob; sender: HrSender; onClose: () => void };

const IN_HISTORY = 'It stands in the job history.';
const firstYear = '1900-01-01';

/** The job as it is now, for "Reload". */
async function jobNow(id: string): Promise<EmployeeJob> {
  const job = await readJob(id);
  if (!job) throw new NotSentError('The job history is not there any more. Close this and open it again.');
  return job;
}

/** Sends one change, says that it is done, and closes the window. Answers a sentence when nothing was sent. */
async function sendChange({ person: { id }, sender, onClose }: Props, path: string, body: object, done: string): Promise<string | void> {
  if (!(await sender.send([id], { path: `/employees/${encodeURIComponent(id)}/${path}`, body }))) return STILL_SENDING;
  showToast(done);
  onClose();
}

/** One change of the job: a start day, a reason, and only the fields that become different. */
export function HrChangeJobSheet(props: Props) {
  const { person, job: opened, onClose } = props;
  const today = companyToday();
  const firstDay = useHrFirstDay();
  const departments = useDepartments();
  const form = useHrForm<JobForm>({
    start: jobFormOf(opened, today), isTakenOnce: true, read: async () => jobFormOf(await jobNow(person.id), today),
    fields: ['from', 'reason', 'shopId', 'departmentId', 'designation', 'manager', 'employmentType', 'legalGroup', 'apprentice'], names: { managerId: 'manager' },
  });
  const { values, problem: { fields: errors } } = form;
  const { from, reason, job } = values;
  const shown = shownJob(values);
  const before = lineOn(job, from);
  const changes = jobChanges(values);
  const later = laterChanges(values);

  const save = () =>
    form.submit(jobProblems(values, firstDay), async () => {
      if (Object.keys(changes).length === 0) return 'Change at least one field.';
      return sendChange(props, 'job', { ...changes, from, reason: reason.trim(), version: job.version }, 'Job changed');
    });

  return (
    <HrFormSheet title="Change the job" subtitle={person.name} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrDateField label="From which day" min={firstDay} max={lastOpenDay(today)} hint="A day in the future waits until then." {...form.field('from')} />
      <HrShopField area="employees" none="No shop" current={before.shop} value={shown.shopId ?? ''} onChange={(shopId) => form.set({ shopId: shopId || null })} error={errors.shopId} />
      <SelectField
        label="Department"
        value={shown.departmentId ?? ''}
        onChange={(departmentId) => form.set({ departmentId: departmentId || null })}
        options={departmentOptions(departments.data, before.department)}
        error={errors.departmentId}
      />
      {departments.isError && !departments.data ? <StaleNotice message="Could not load the list of departments." onRetry={() => void departments.refetch()} /> : null}
      <HrTextField label="Designation" maxLength={100} value={shown.designation} onChange={(designation) => form.set({ designation })} error={errors.designation} />
      <HrPersonField label="Reports to" none="Nobody" excludeId={person.id} value={shown.manager} onChange={(manager) => form.set({ manager })} error={errors.manager} />
      <SelectField label="Employment type" value={shown.employmentType} onChange={(type) => form.set({ employmentType: type as EmploymentType })} options={[...EMPLOYMENT_TYPES]} error={errors.employmentType} />
      <SelectField
        label="Legal group"
        hint="Working hours, leave and the pay day depend on it. Ask your labour consultant when you are not sure."
        value={shown.legalGroup ?? ''}
        onChange={(group) => form.set({ legalGroup: (group || null) as LegalGroup | null })}
        options={[{ value: '', label: 'Not chosen' }, ...LEGAL_GROUPS]}
        error={errors.legalGroup}
      />
      <HrYesNoField label="Apprentice" value={shown.apprentice} onChange={(apprentice) => form.set({ apprentice })} error={errors.apprentice} />
      <HrReasonField hint={IN_HISTORY} {...form.field('reason')} />
      {changes.shopId !== undefined && from < today ? <HrSheetText tone="warning">{`The shop changes from ${formatDay(from)} on. Holidays and attendance of those days follow the new shop.`}</HrSheetText> : null}
      {later.length > 0 ? <HrSheetText>{`A change from ${later.join(' and from ')} is already entered. It keeps what it changed itself, and takes the rest from this one.`}</HrSheetText> : null}
    </HrFormSheet>
  );
}

export function HrLastDaySheet(props: Props) {
  const { person, job: opened, onClose } = props;
  const today = companyToday();
  const { allRuns, ...known } = useKnownOfJob(person, today);
  const form = useHrForm<LastDayForm>({ start: lastDayFormOf(opened), isTakenOnce: true, read: async () => lastDayFormOf(await jobNow(person.id)), fields: ['day', 'kind', 'reason'] });
  const { values } = form;
  const { job, day, kind, reason } = values;
  const old = job.lastDay;
  const firstDay = useHrFirstDay();
  const needsReason = lastDayNeedsReason(values);
  // The day that is saved already may always be confirmed.
  const isPossible = day !== '' && (isOpenDay(day, { firstDay, today }) || day === old?.day);

  const save = () =>
    form.submit(lastDayProblems(values, firstDay), () =>
      sendChange(props, 'last-day', { day, kind, ...(reason.trim() ? { reason: reason.trim() } : {}), version: job.version }, 'Last day saved'),
    );

  return (
    <HrFormSheet title={old ? 'Change the last day' : 'Enter the last day'} subtitle={person.name} form={form} label="Save last day" onSave={() => void save()} onClose={onClose}>
      <HrDateField label="Last working day" min={old && old.day < firstDay ? old.day : firstDay} max={lastOpenDay(today)} {...form.field('day')} />
      <SelectField label="How the job ends" placeholder="Choose one" options={[...LEAVING_KINDS]} value={kind} onChange={(next) => form.set({ kind: next as LeavingKind })} error={form.problem.fields.kind} />
      <HrReasonField label={needsReason ? 'Reason' : 'Reason, if you want to add one'} hint={IN_HISTORY} {...form.field('reason')} />
      <HrWhatHappens effects={isPossible ? [...lastDayEffects(day, { ...known, job }), ...(day === old?.day ? [] : leaverDraftText(allRuns, person.id, old?.day))] : []} />
    </HrFormSheet>
  );
}

/** Also for somebody who is on notice or has left without a last day: the same step sets them back to Active. */
export function HrTakeBackLastDaySheet(props: Props) {
  const { person, job: opened, onClose } = props;
  const { allRuns, ...known } = useKnownOfJob(person, companyToday());
  const form = useHrForm<{ job: EmployeeJob; reason: string }>({ start: { job: opened, reason: '' }, isTakenOnce: true, read: async () => ({ job: await jobNow(person.id), reason: '' }), fields: ['reason'] });
  const { job, reason } = form.values;
  const words = job.lastDay
    ? { title: 'Take back the last day?', label: 'Take it back', done: 'Last day taken back' }
    : { title: `Set ${person.name} back to Active?`, label: 'Set back to Active', done: 'Set back to Active' };

  const save = () =>
    form.submit(reason.trim() ? {} : { reason: 'Write why.' }, () => sendChange(props, 'last-day/take-back', { reason: reason.trim(), version: job.version }, words.done));

  return (
    <HrFormSheet title={words.title} subtitle={person.name} form={form} label={words.label} onSave={() => void save()} onClose={onClose}>
      <HrWhatHappens effects={[...lastDayTakenBackEffects({ ...known, job }), ...leaverDraftText(allRuns, person.id, job.lastDay?.day)]} />
      <HrReasonField hint={IN_HISTORY} {...form.field('reason')} />
    </HrFormSheet>
  );
}

export function HrJoiningDaySheet(props: Props) {
  const { person, job: opened, onClose } = props;
  const today = companyToday();
  const { allRuns: _allRuns, ...known } = useKnownOfJob(person, today);
  const formOf = (job: EmployeeJob): JoiningDayForm => ({ job, day: job.joiningDay ?? '', reason: '' });
  const form = useHrForm<JoiningDayForm>({ start: formOf(opened), isTakenOnce: true, read: async () => formOf(await jobNow(person.id)), fields: ['day', 'reason'] });
  const { job, day, reason } = form.values;

  const save = () =>
    form.submit(joiningDayProblems(form.values), () => sendChange(props, 'joining-day', { day, reason: reason.trim(), version: job.version }, 'Joining day changed'));

  return (
    <HrFormSheet title="Change the joining day" subtitle={person.name} form={form} label="Save" onSave={() => void save()} onClose={onClose}>
      <HrDateField label="Joining day" min={firstYear} {...form.field('day')} />
      <HrReasonField hint={IN_HISTORY} {...form.field('reason')} />
      <HrWhatHappens effects={day ? joiningDayEffects(day, { ...known, job }, person.dateOfBirth) : []} />
    </HrFormSheet>
  );
}

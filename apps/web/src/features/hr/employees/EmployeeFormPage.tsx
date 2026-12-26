import { useRef, useState } from 'react';
import { useLocation, useNavigate, useParams } from 'react-router-dom';
import { toast } from 'sonner';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useEmployeeJob } from '@/hooks/use-employee-job';
import {
  useCreateEmployee,
  useEmployeeDepartments,
  useEmployeeForEdit,
  useEmployeeShops,
  useUpdateEmployee,
  type Employee,
  type HiddenNumberField,
} from '@/hooks/use-employees';
import { useBankYesNeeded, useNoticePerson } from '@/hooks/use-hr-notice';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { showActionSuccess } from '@/lib/action-feedback';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { useIsOwnRecord, useIsPayHiddenFromMe } from '../door/use-hr-can';
import { changedMeanwhile, under18Text } from '../job/job-text';
import { CHANGE_WORDS } from '../payroll/change-words';
import { companyToday } from '../payroll/payroll-format';
import { Banner, Button, Card, LoadProblem, Note, TextLink } from '../ui/basics';
import { Field, SelectField, TextArea, TextField, type Option } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import {
  CHECKED_FIELD_NAMES,
  emptyForm,
  employeeChanges,
  employeeFormErrors,
  employeeSaveProblem,
  formFromEmployee,
  newEmployee,
  onNewerRecord,
  PRIVATE_FIELDS,
  sameNameMessage,
  wasShown,
  type EmployeeForm,
} from './employee-form';
import { EMPLOYEE_STATUSES, EMPLOYMENT_TYPES, GENDERS, OTHER_IDS, PAY_TYPES, RELATIVES } from './employee-status';
import { EmployeePicker } from './EmployeePicker';
import { FROM_HR, jobTabPath, ownRecordNote, PAY_HIDDEN_NOTE } from './form-link';
import { NumberField } from './NumberField';
import { FIRST_EMPLOYEE_YEAR, unfinishedInputs, yearProblem } from './typed-inputs';

/** New employee, and at `/hr/employees/:id/edit` the same form for one who is already there. */
export function EmployeeFormPage() {
  const { id } = useParams();
  return id ? <EditEmployee key={id} id={id} /> : <Editor employee={null} />;
}

/**
 * Loads the full record first: the list has no pay, bank, manager or address, and saving from it would lose them. And
 * whether the company has job histories. When that cannot be known the form has the fields of the job: the server takes
 * them in either case.
 */
function EditEmployee({ id }: { id: string }) {
  const query = useEmployeeForEdit(id);
  const job = useEmployeeJob(id);
  // Only the first answer is waited for: when it failed and is asked again, somebody is typing in the form already.
  const isAsked = job.isPending && job.errorUpdateCount === 0;
  return <Loaded query={{ ...query, data: isAsked ? undefined : query.data }}>{(employee) => <Editor employee={employee} hasJobTab={!!job.data} onRead={query.refetch} />}</Loaded>;
}

const NONE = 'none';
const NOT_ENTERED: Option = { value: NONE, label: 'Not entered' };
const asOptions = (words: string[]): Option[] => words.map((word) => ({ value: word, label: word }));

/** Keeps the record's own choice in the list when it has since been switched off, so the field never looks empty. */
function withCurrent(options: Option[], current: Option | null): Option[] {
  return current && !options.some((o) => o.value === current.value) ? [...options, current] : options;
}

/**
 * An edit sends only what was changed. Pay and bank show only to those who may change them. `hasJobTab`: the job, the
 * joining day and the last day are changed on the tab Job history, where each change gets its day and its reason.
 */
function Editor({ employee, hasJobTab = false, onRead }: { employee: Employee | null; hasJobTab?: boolean; onRead?: () => Promise<{ data?: Employee; error?: unknown }> }) {
  const navigate = useNavigate();
  const { state } = useLocation();
  // The record the form started from. It stays the same while someone types, so the comparison stays right.
  const [loaded, setLoaded] = useState(employee);
  // Nor do its fields come and go.
  const [jobElsewhere] = useState(hasJobTab);
  const [form, setForm] = useState<EmployeeForm>(() => (employee ? formFromEmployee(employee) : emptyForm()));
  const [errors, setErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  /** Who has changed the record since the form was opened. */
  const [changed, setChanged] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const createEmployee = useCreateEmployee();
  const updateEmployee = useUpdateEmployee();
  const departments = useEmployeeDepartments();
  const shops = useEmployeeShops();
  const user = useAuthStore((s) => s.user);
  const isPayHidden = useIsPayHiddenFromMe(loaded);
  const hasBankRight = hasPermission(user, 'employee:private');
  const canSetBank = hasBankRight && !isPayHidden && (!loaded || wasShown(loaded, PRIVATE_FIELDS));
  // Somebody may change pay without seeing it, but not where the bank fields they may see were left out.
  const canSetPay = hasPermission(user, 'payroll:manage') && !isPayHidden && (canSetBank || !hasBankRight);
  // In a company with the new payroll the pay is set on the tab Salary. What was typed here before that was known stays.
  const hasSalaryTab = !!usePaySetup('', hasPermission(user, 'payroll:read')).data;
  const hasBasicPay = !hasSalaryTab || form.basicSalary !== (loaded ? formFromEmployee(loaded) : emptyForm()).basicSalary;
  const isOwn = useIsOwnRecord(loaded);
  // These are there in a company with job histories.
  const settings = useHrSettings();
  // A server from before the newer fields has no version of the record.
  const hasNewerFields = !!settings.data && (!loaded || loaded.version !== undefined);
  // With the privacy notice on, an account is written down only after the person's yes. The server checks it too.
  const asksForYes = useBankYesNeeded(canSetBank).data === true;
  const notice = useNoticePerson(loaded?.id ?? '', asksForYes && loaded !== null);
  const needsBankYes = asksForYes && (!loaded || (notice.data !== undefined && notice.data.bank !== 'YES'));
  const hasBankData = Boolean(loaded && (loaded.bankAccountNumber || loaded.bankAccountName || loaded.bankIfsc || loaded.upiId));
  // The server's rule: not for somebody who had left before.
  const hadLeft = loaded?.status === 'EXITED' || loaded?.isActive === false;
  const todayIsSaved = form.status === 'EXITED' && !form.exitDate && !hadLeft;
  const fieldsRef = useRef<HTMLDivElement>(null);
  const attendance = useHrSetupAvailable(true);
  // Only where it makes a difference. While a year is typed, the browser gives days such as in the year 2.
  const today = companyToday();
  const startsOn = form.joiningDate > today ? form.joiningDate : today;
  const under18 = (attendance.data || settings.data) && !yearProblem(startsOn, FIRST_EMPLOYEE_YEAR) && !yearProblem(form.dateOfBirth, FIRST_EMPLOYEE_YEAR)
    ? under18Text(form.dateOfBirth, startsOn, attendance.data === true)
    : null;

  const set = <K extends keyof EmployeeForm>(key: K, value: EmployeeForm[K]) => setForm({ ...form, [key]: value });
  type TextKey = { [K in keyof EmployeeForm]: EmployeeForm[K] extends string ? K : never }[keyof EmployeeForm];
  const field = (key: TextKey, error: string = key) => ({ value: form[key], onChange: (value: string) => set(key, value), error: errors[error] });
  /** A dropdown whose first entry clears the field. */
  const optional = (key: 'departmentId' | 'shopId' | 'gender' | 'fatherOrHusband' | 'idProofType') => ({ value: form[key] || NONE, onChange: (value: string) => set(key, value === NONE ? '' : value), error: errors[key] });

  const isRemoved = (key: HiddenNumberField) => form.removed.includes(key);
  /** The form with a saved number removed, or kept again. */
  const toggled = (key: HiddenNumberField) => ({ ...form, [key]: '', removed: isRemoved(key) ? form.removed.filter((other) => other !== key) : [...form.removed, key] });
  const number = (key: HiddenNumberField) => ({
    saved: loaded?.[key], isRemoved: isRemoved(key), value: form[key], error: errors[key],
    // A new number takes the place of the saved one.
    onChange: (value: string) => setForm({ ...form, [key]: value, removed: form.removed.filter((other) => other !== key) }),
    onToggle: () => setForm(toggled(key)),
  });

  // With the new payroll an account is entered on its own tab, from a day on. What was typed here before that was known stays.
  const asksForAccounts = canSetBank && hasPermission(user, 'payroll:read');
  const paySetup = usePaySetup('', asksForAccounts);
  const accounts = useBankAccounts(loaded?.id ?? '', asksForAccounts);
  const opened = loaded ? formFromEmployee(loaded) : emptyForm();
  const hasTypedBank = isRemoved('bankAccountNumber') || (['bankAccountName', 'bankAccountNumber', 'bankIfsc', 'upiId'] as const).some((key) => form[key] !== opened[key]);
  const isBankElsewhere = !!(loaded ? accounts.data : paySetup.data) && !hasTypedBank;

  /** Back to the page that opened the form, with its search and filters. An address opened by itself has nothing to go back to. */
  const leave = () => ((state as typeof FROM_HR | null)?.fromHr ? navigate(-1) : navigate(loaded ? `/hr/employees/${loaded.id}` : '/hr/employees'));

  function toggleBankData() {
    if (!loaded) return;
    const { bankAccountName, bankIfsc, upiId } = formFromEmployee(loaded);
    setForm({ ...toggled('bankAccountNumber'), ...(isRemoved('bankAccountNumber') ? { bankAccountName, bankIfsc, upiId } : { bankAccountName: '', bankIfsc: '', upiId: '' }) });
  }

  /** What the ID was goes with its number. */
  function toggleOtherId() {
    setForm({ ...toggled('idProofNumber'), idProofType: isRemoved('idProofNumber') ? (loaded?.idProofType ?? '') : '' });
  }

  /** Without another ID there is no number of it either. Choosing one again keeps the saved number. */
  function chooseOtherId(value: string) {
    const idProofType = value === NONE ? '' : value;
    const turns = !!loaded?.idProofNumber && isRemoved('idProofNumber') !== !idProofType;
    setForm({ ...(turns ? toggled('idProofNumber') : form), idProofType });
  }

  /** Takes in the record as it is now. What was typed stays. */
  async function readAgain() {
    if (!loaded || !onRead) return;
    setSaving(true);
    const { data, error } = await onRead();
    setSaving(false);
    setChanged(null);
    setErrors({});
    // The next save is refused again, so this one can be asked for again.
    if (error || !data) return setFormError(employeeSaveProblem(error).message);
    setFormError('');
    setForm((now) => onNewerRecord(now, loaded, data));
    setLoaded(data);
  }

  async function save() {
    const payload = loaded ? employeeChanges(loaded, form) : newEmployee(form, hasNewerFields);
    const found = { ...employeeFormErrors(form, payload, Boolean(loaded)), ...unfinishedInputs(fieldsRef.current) };
    setErrors(found);
    const [firstField, firstError] = Object.entries(found)[0] ?? [];
    // The date and number messages do not say which field they are about, and the field may be out of sight.
    const fieldName = firstField ? CHECKED_FIELD_NAMES[firstField] : undefined;
    setFormError(fieldName ? `${fieldName}: ${firstError}` : (firstError ?? ''));
    if (firstError) return;
    if (loaded && Object.keys(payload).length === 0) {
      leave();
      return;
    }
    setSaving(true);
    try {
      const saved = loaded
        ? await updateEmployee.mutateAsync({ id: loaded.id, payload: loaded.version === undefined ? payload : { ...payload, version: loaded.version } })
        : await createEmployee.mutateAsync(payload);
      const done = loaded ? 'Employee updated' : 'Employee added';
      showActionSuccess({ message: saved.bankWaits ? CHANGE_WORDS.bankSaved(done) : done });
      const sameName = sameNameMessage(saved);
      if (sameName) toast.warning(sameName, { duration: 12_000 });
      if (loaded) leave();
      else navigate(`/hr/employees/${saved.id}`, { replace: true });
    } catch (err: unknown) {
      const problem = employeeSaveProblem(err);
      setErrors(problem.fieldErrors);
      setFormError(problem.message);
      setChanged(changedMeanwhile(err));
    } finally {
      setSaving(false);
    }
  }

  const title = loaded ? `Edit ${loaded.name}` : 'New employee';
  const two = 'grid grid-cols-1 gap-4 p-5 sm:grid-cols-2';
  const wide = 'sm:col-span-2';
  return (
    <form noValidate className="contents" onSubmit={(event) => { event.preventDefault(); if (!saving) void save(); }}>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: title }]}
        title={title}
        subtitle="Only the full name is required. The rest can be filled in later."
        actions={(
          <>
            <Button look="secondary" disabled={saving} onClick={leave}>Cancel</Button>
            <Button type="submit" busy={saving && 'Saving'}>{loaded ? 'Save changes' : 'Save employee'}</Button>
          </>
        )}
      />
      {isOwn && <Banner tone="info" title={ownRecordNote(!!settings.data)} />}
      {isPayHidden && <Banner tone="info" icon="lock" title={PAY_HIDDEN_NOTE} />}
      {changed
        ? <Banner tone="danger" title={changed} message="Nothing was saved. Reload to see it. What you typed stays." action={<Button look="secondary" size="small" busy={saving && 'Loading'} onClick={() => void readAgain()}>Reload</Button>} />
        : formError && <Banner tone="danger" title="The employee was not saved" message={formError} />}
      <div ref={fieldsRef} className="flex flex-col items-stretch gap-5 xl:flex-row xl:items-start">
        <div className="flex min-w-0 flex-[1.52] flex-col gap-5">
          <Card className={two}>
            <h2 className={`hr-headline ${wide}`}>Personal details</h2>
            <TextField label="Full name" placeholder="Full name" autoComplete="off" autoFocus {...field('name')} />
            <TextField label="Employee number" placeholder="EMP-00001" autoComplete="off" helper={loaded ? undefined : 'Leave it empty to number automatically.'} {...field('employeeCode')} />
            <TextField label="Email" type="email" placeholder="Enter email" autoComplete="off" {...field('email')} />
            <TextField label="Phone" type="tel" placeholder="+91 90000 00000" autoComplete="off" helper={isPayHidden ? 'Only the Owner can change this number.' : 'The phone app opens with this number.'} readOnly={isPayHidden} {...field('phone')} />
            <TextField label="Date of birth" name="dateOfBirth" type="date" helper={under18} {...field('dateOfBirth')} />
            {hasNewerFields && (
              <>
                <SelectField label="Gender" options={withCurrent([NOT_ENTERED, ...asOptions(GENDERS)], loaded?.gender ? { value: loaded.gender, label: loaded.gender } : null)} {...optional('gender')} />
                <TextField label="Father's or husband's name" placeholder="Full name" autoComplete="off" maxLength={150} helper="For payslips and registers." {...field('fatherOrHusbandName')} />
                <SelectField label="Father or husband" options={[NOT_ENTERED, ...RELATIVES]} {...optional('fatherOrHusband')} />
              </>
            )}
            <TextField label="Emergency contact" placeholder="Name and phone" autoComplete="off" {...field('emergencyContact')} />
            <TextArea label="Address" placeholder="Enter address" className={wide} {...field('address')} />
          </Card>
          {canSetPay && (
            <Card className={two}>
              <h2 className={`hr-headline ${wide}`}>Pay</h2>
              <SelectField label="Pay basis" options={PAY_TYPES} helper={hasSalaryTab ? 'What is paid is set on the tab Salary of the person.' : undefined} {...field('payType')} />
              {hasBasicPay && <TextField label="Basic pay" name="basicSalary" type="number" min="0" step="0.01" placeholder="0" helper="For your records. Payroll pays what is set under Payroll, Pay structures." {...field('basicSalary')} />}
            </Card>
          )}
          {canSetBank && isBankElsewhere && (
            <Card className="flex flex-col gap-3 p-5">
              <h2 className="hr-headline">Bank</h2>
              <Note icon="info">{loaded
                ? <>The bank account is changed on the tab <TextLink to={`/hr/employees/${encodeURIComponent(loaded.id)}?tab=bank`} className="hr-foot-strong">Bank and pay</TextLink>, from its own day.</>
                : 'Save the employee first. Then enter the account on the tab Bank and pay.'}</Note>
            </Card>
          )}
          {canSetBank && !isBankElsewhere && needsBankYes && (
            <Card className="flex flex-col items-start gap-3 p-5">
              <h2 className="hr-headline">Bank</h2>
              <Note icon="lock">{loaded
                ? 'This person has not said yes to the bank text of the privacy notice. They answer in the phone app, or you record "Signed on paper" under Login and phones. Then the account can be entered here.'
                : 'Save the employee first. They say yes to the bank text of the privacy notice, in the phone app or on paper, and then the account can be entered.'}</Note>
              {hasBankData && <p className="hr-sub">{isRemoved('bankAccountNumber') ? 'The saved bank details are removed when you save.' : 'Bank details from before are saved and stay in use.'}</p>}
              {hasBankData && <Button look="tertiary" size="small" onClick={toggleBankData}>{isRemoved('bankAccountNumber') ? 'Keep the bank details' : 'Remove the bank details'}</Button>}
            </Card>
          )}
          {canSetBank && !isBankElsewhere && !needsBankYes && (
            <Card className={two}>
              <h2 className={`hr-headline ${wide}`}>Bank</h2>
              <TextField label="Bank account holder" placeholder="Name on the account" autoComplete="off" {...field('bankAccountName')} />
              <NumberField label="Account number" inputMode="numeric" placeholder="Enter account number" {...number('bankAccountNumber')} />
              <TextField label="IFSC code" placeholder="HDFC0000123" autoComplete="off" {...field('bankIfsc')} onChange={(value) => set('bankIfsc', value.toUpperCase())} />
              <TextField label="UPI id" placeholder="name@bank" autoComplete="off" {...field('upiId')} />
            </Card>
          )}
          {canSetBank && hasNewerFields && !isOwn && (
            <Card className={two}>
              <h2 className={`hr-headline ${wide}`}>ID numbers</h2>
              <NumberField label="PAN" placeholder="ABCDE1234F" {...number('panNumber')} />
              <NumberField label="PF number (UAN)" inputMode="numeric" placeholder="12 digits" {...number('uanNumber')} />
              <NumberField label="ESI number" inputMode="numeric" placeholder="10 digits" {...number('esiNumber')} />
              <TextField label="Aadhaar, last four digits" inputMode="numeric" placeholder="1234" autoComplete="off" helper="Never the whole number." {...field('aadhaarLast4')} />
              <SelectField label="Another ID" options={withCurrent([{ value: NONE, label: 'None' }, ...asOptions(OTHER_IDS)], loaded?.idProofType ? { value: loaded.idProofType, label: loaded.idProofType } : null)} {...optional('idProofType')} onChange={chooseOtherId} />
              <NumberField label="ID number" placeholder="Number of the other ID" {...number('idProofNumber')} onToggle={toggleOtherId} />
            </Card>
          )}
        </div>
        <Card className="flex min-w-0 flex-1 flex-col gap-4 p-5">
          <h2 className="hr-headline">{jobElsewhere ? 'Job and notes' : 'Job details'}</h2>
          {loaded && jobElsewhere
            ? <Note icon="info">Shop, department, designation, manager, joining day and last day are changed on the tab <TextLink to={jobTabPath(loaded.id)} className="hr-foot-strong">Job history</TextLink>, each from its own day.</Note>
            : (
              <>
                <SelectField
                  label="Department"
                  options={[{ value: NONE, label: 'No department' }, ...withCurrent((departments.data ?? []).filter((d) => d.isActive).map((d) => ({ value: d.id, label: d.name })), loaded?.department ? { value: loaded.department.id, label: loaded.department.name } : null)]}
                  {...optional('departmentId')}
                />
                {departments.isError && <LoadProblem what="list of departments" error={departments.error} onRetry={() => void departments.refetch()} />}
                <TextField label="Designation" placeholder="Enter designation" {...field('designation')} />
                <SelectField label="Employment type" options={EMPLOYMENT_TYPES} {...field('employmentType')} />
                <SelectField
                  label="Work location"
                  options={[{ value: NONE, label: 'Office / none' }, ...withCurrent((shops.data ?? []).map((s) => ({ value: s.id, label: s.shopName })), loaded?.shop ? { value: loaded.shop.id, label: loaded.shop.shopName } : null)]}
                  {...optional('shopId')}
                />
                {shops.isError && <LoadProblem what="list of locations" error={shops.error} onRetry={() => void shops.refetch()} />}
                <Field label="Reports to" helper="The manager, if any." error={errors.reportsToId}>
                  {(control) => <EmployeePicker {...control} value={form.reportsTo} onChange={(next) => set('reportsTo', next)} excludeId={loaded?.id} noneLabel="No manager" />}
                </Field>
                <SelectField label="Status" options={EMPLOYEE_STATUSES} {...field('status')} />
                <TextField label="Joining date" name="joiningDate" type="date" {...field('joiningDate')} />
                <TextField label="Last working day" name="exitDate" type="date" helper={todayIsSaved ? 'Left empty, today is saved, and pay runs until then.' : 'For staff leaving the company.'} {...field('exitDate')} />
              </>
            )}
          <TextArea label="Notes" placeholder="Anything else worth keeping on record" {...field('notes')} />
        </Card>
      </div>
    </form>
  );
}

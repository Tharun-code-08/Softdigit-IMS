import { useRef, useState } from 'react';
import { toast } from 'sonner';
import { FormErrorBanner, QueryErrorLine, QueryState } from '@/components/shared';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { Select, SelectContent, SelectItem, SelectTrigger, SelectValue } from '@/components/ui/select';
import { Textarea } from '@/components/ui/textarea';
import {
  useCreateEmployee,
  useEmployeeDepartments,
  useEmployeeForEdit,
  useUpdateEmployee,
  type Employee,
} from '@/hooks/use-employees';
import { useShops } from '@/hooks/use-shops';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { showActionSuccess } from '@/lib/action-feedback';
import {
  CHECKED_FIELD_NAMES,
  emptyForm,
  employeeChanges,
  employeeFormErrors,
  employeePayload,
  employeeSaveProblem,
  formFromEmployee,
  sameNameMessage,
  type EmployeeForm,
} from './employee-form';
import { EmployeePicker } from './EmployeePicker';
import { LabelledField } from './LabelledField';
import { unfinishedInputs } from './typed-inputs';

export const EMPLOYMENT_TYPES = [
  { value: 'FULL_TIME', label: 'Full time' },
  { value: 'PART_TIME', label: 'Part time' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'INTERN', label: 'Intern' },
];

export const PAY_TYPES = [
  { value: 'MONTHLY', label: 'Per month' },
  { value: 'HOURLY', label: 'Per hour' },
];

type Option = { value: string; label: string };

/** Keeps the record's own choice in the list when it has since been switched off, so the field never looks empty. */
function withCurrent(options: Option[], current: Option | null): Option[] {
  return current && !options.some((o) => o.value === current.value) ? [...options, current] : options;
}

/** The shared form body: personal details, job details, and pay and bank for those who may change them. */
function EmployeeFormFields({
  form,
  setForm,
  employee,
  fieldErrors,
}: {
  form: EmployeeForm;
  setForm: (next: EmployeeForm) => void;
  /** The loaded record when editing, null when adding. */
  employee: Employee | null;
  fieldErrors: Record<string, string>;
}) {
  const departments = useEmployeeDepartments();
  const shops = useShops();
  const user = useAuthStore((s) => s.user);
  const canSetPay = hasPermission(user, 'payroll:manage');
  const canSetBank = hasPermission(user, 'employee:private');
  const savedAccount = employee?.bankAccountNumber ?? null;
  const set = <K extends keyof EmployeeForm>(key: K, value: EmployeeForm[K]) => setForm({ ...form, [key]: value });
  const departmentOptions = withCurrent(
    (departments.data ?? []).map((d) => ({ value: d.id, label: d.name })),
    employee?.department ? { value: employee.department.id, label: employee.department.name } : null,
  );
  const shopOptions = withCurrent(
    (shops.data ?? []).map((s) => ({ value: s.id, label: s.shopName })),
    employee?.shop ? { value: employee.shop.id, label: employee.shop.shopName } : null,
  );

  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <h3 className="text-sm font-semibold">Personal details</h3>
        <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-2">
          <LabelledField label="Full name" className="max-md:col-span-2" error={fieldErrors.name}>
            {(control) => <Input {...control} value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Asha Rao" autoFocus />}
          </LabelledField>
          <LabelledField label="Employee number" className="max-md:col-span-2" hint={employee ? undefined : 'Leave blank to number automatically (EMP-00001 style)'} error={fieldErrors.employeeCode}>
            {(control) => <Input {...control} value={form.employeeCode} onChange={(e) => set('employeeCode', e.target.value)} placeholder="EMP-00001" />}
          </LabelledField>
          <LabelledField label="Email" className="max-md:col-span-2" error={fieldErrors.email}>
            {(control) => <Input {...control} type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="asha@company.com" />}
          </LabelledField>
          <LabelledField label="Phone" className="max-md:col-span-1" error={fieldErrors.phone}>
            {(control) => <Input {...control} value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+91 98000 00000" />}
          </LabelledField>
          <LabelledField label="Date of birth" className="max-md:col-span-1" error={fieldErrors.dateOfBirth}>
            {(control) => <Input {...control} name="dateOfBirth" type="date" value={form.dateOfBirth} onChange={(e) => set('dateOfBirth', e.target.value)} />}
          </LabelledField>
          <LabelledField label="Emergency contact" className="max-md:col-span-2" hint="Who to call, with their number" error={fieldErrors.emergencyContact}>
            {(control) => <Input {...control} value={form.emergencyContact} onChange={(e) => set('emergencyContact', e.target.value)} placeholder="Ravi — +91 97000 00000" />}
          </LabelledField>
          <LabelledField label="Address" className="col-span-2" error={fieldErrors.address}>
            {(control) => <Textarea {...control} rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} />}
          </LabelledField>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-semibold">Job details</h3>
        <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-2">
          <LabelledField label="Department" className="max-md:col-span-1" error={fieldErrors.departmentId}>
            {(control) => (
              <>
                <Select value={form.departmentId || 'none'} onValueChange={(v) => set('departmentId', v === 'none' ? '' : v)}>
                  <SelectTrigger {...control}><SelectValue placeholder="No department" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">No department</SelectItem>
                    {departmentOptions.map((d) => (
                      <SelectItem key={d.value} value={d.value}>{d.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {departments.isError ? <QueryErrorLine error={departments.error} what="departments" onRetry={() => void departments.refetch()} /> : null}
              </>
            )}
          </LabelledField>
          <LabelledField label="Designation" className="max-md:col-span-1" error={fieldErrors.designation}>
            {(control) => <Input {...control} value={form.designation} onChange={(e) => set('designation', e.target.value)} placeholder="Store supervisor" />}
          </LabelledField>
          <LabelledField label="Employment type" className="max-md:col-span-1" error={fieldErrors.employmentType}>
            {(control) => (
              <Select value={form.employmentType} onValueChange={(v) => set('employmentType', v)}>
                <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                <SelectContent>
                  {EMPLOYMENT_TYPES.map((t) => (
                    <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                  ))}
                </SelectContent>
              </Select>
            )}
          </LabelledField>
          <LabelledField label="Work location" className="max-md:col-span-1" error={fieldErrors.shopId}>
            {(control) => (
              <>
                <Select value={form.shopId || 'none'} onValueChange={(v) => set('shopId', v === 'none' ? '' : v)}>
                  <SelectTrigger {...control}><SelectValue placeholder="Office / none" /></SelectTrigger>
                  <SelectContent>
                    <SelectItem value="none">Office / none</SelectItem>
                    {shopOptions.map((s) => (
                      <SelectItem key={s.value} value={s.value}>{s.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
                {shops.isError ? <QueryErrorLine error={shops.error} what="locations" onRetry={() => void shops.refetch()} /> : null}
              </>
            )}
          </LabelledField>
          <LabelledField label="Joining date" className="max-md:col-span-1" error={fieldErrors.joiningDate}>
            {(control) => <Input {...control} name="joiningDate" type="date" value={form.joiningDate} onChange={(e) => set('joiningDate', e.target.value)} />}
          </LabelledField>
          <LabelledField label="Last working day" className="max-md:col-span-1" hint="For staff leaving the company" error={fieldErrors.exitDate}>
            {(control) => <Input {...control} name="exitDate" type="date" value={form.exitDate} onChange={(e) => set('exitDate', e.target.value)} />}
          </LabelledField>
          <LabelledField label="Reports to" className="max-md:col-span-1" hint="The manager, if any" error={fieldErrors.reportsToId}>
            {(control) => (
              <EmployeePicker {...control} value={form.reportsTo} onChange={(next) => set('reportsTo', next)} excludeId={employee?.id} noneLabel="No manager" />
            )}
          </LabelledField>
          <LabelledField label="Status" className="max-md:col-span-1" error={fieldErrors.status}>
            {(control) => (
              <Select value={form.status} onValueChange={(v) => set('status', v)}>
                <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                <SelectContent>
                  <SelectItem value="ACTIVE">Active</SelectItem>
                  <SelectItem value="ON_NOTICE">On notice</SelectItem>
                  <SelectItem value="EXITED">Exited</SelectItem>
                </SelectContent>
              </Select>
            )}
          </LabelledField>
        </div>
      </section>

      {canSetPay ? (
        <section className="space-y-4">
          <h3 className="text-sm font-semibold">Pay</h3>
          <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-2">
            <LabelledField label="Pay basis" className="max-md:col-span-1" error={fieldErrors.payType}>
              {(control) => (
                <Select value={form.payType} onValueChange={(v) => set('payType', v)}>
                  <SelectTrigger {...control}><SelectValue /></SelectTrigger>
                  <SelectContent>
                    {PAY_TYPES.map((t) => (
                      <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                    ))}
                  </SelectContent>
                </Select>
              )}
            </LabelledField>
            <LabelledField label="Basic pay" className="max-md:col-span-1" hint="For your records. Payroll pays what is set under Payroll, Pay structures." error={fieldErrors.basicSalary}>
              {(control) => <Input {...control} name="basicSalary" type="number" min="0" step="0.01" value={form.basicSalary} onChange={(e) => set('basicSalary', e.target.value)} placeholder="35000" />}
            </LabelledField>
          </div>
        </section>
      ) : null}

      {canSetBank ? (
        <section className="space-y-4">
          <h3 className="text-sm font-semibold">Bank</h3>
          <div className="grid gap-4 max-md:grid-cols-2 max-md:gap-3 sm:grid-cols-2">
            <LabelledField label="Bank account holder" className="max-md:col-span-2" error={fieldErrors.bankAccountName}>
              {(control) => <Input {...control} value={form.bankAccountName} onChange={(e) => set('bankAccountName', e.target.value)} />}
            </LabelledField>
            <LabelledField
              label="Account number"
              className="max-md:col-span-2"
              hint={savedAccount ? (form.removeBankAccount ? 'The saved number is removed when you save.' : `Saved: ${savedAccount}. Type a new number to replace it.`) : undefined}
              error={fieldErrors.bankAccountNumber}
            >
              {(control) => (
                <>
                  <Input {...control} autoComplete="off" value={form.bankAccountNumber} onChange={(e) => setForm({ ...form, bankAccountNumber: e.target.value, removeBankAccount: false })} />
                  {savedAccount && !form.bankAccountNumber ? (
                    <Button type="button" variant="link" size="sm" className="h-auto p-0" onClick={() => set('removeBankAccount', !form.removeBankAccount)}>
                      {form.removeBankAccount ? 'Keep the saved number' : 'Remove the saved number'}
                    </Button>
                  ) : null}
                </>
              )}
            </LabelledField>
            <LabelledField label="IFSC code" className="max-md:col-span-2" error={fieldErrors.bankIfsc}>
              {(control) => <Input {...control} value={form.bankIfsc} onChange={(e) => set('bankIfsc', e.target.value.toUpperCase())} placeholder="HDFC0000123" />}
            </LabelledField>
            <LabelledField label="UPI id" className="max-md:col-span-2" error={fieldErrors.upiId}>
              {(control) => <Input {...control} value={form.upiId} onChange={(e) => set('upiId', e.target.value)} placeholder="name@bank" />}
            </LabelledField>
          </div>
        </section>
      ) : null}

      <section>
        <LabelledField label="Notes" error={fieldErrors.notes}>
            {(control) => <Textarea {...control} rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Anything else worth keeping on record" />}
          </LabelledField>
      </section>
    </div>
  );
}

/** Adds an employee, or edits a loaded one. An edit sends only what was changed. */
export function EmployeeEditor({
  employee = null,
  onDone,
  onCancel,
  onSavingChange,
}: {
  employee?: Employee | null;
  /** After a save, or after "Save changes" with nothing changed. */
  onDone: () => void;
  onCancel?: () => void;
  /** Lets a panel stay open while a save runs, so a refusal is always seen. */
  onSavingChange?: (saving: boolean) => void;
}) {
  // The record the form started from. It stays the same while someone types, so the comparison stays right.
  const [loaded] = useState(employee);
  const [form, setForm] = useState<EmployeeForm>(() => (employee ? formFromEmployee(employee) : emptyForm()));
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');
  const createEmployee = useCreateEmployee();
  const updateEmployee = useUpdateEmployee();
  const [saving, setSavingState] = useState(false);
  const setSaving = (next: boolean) => {
    setSavingState(next);
    onSavingChange?.(next);
  };

  const fieldsRef = useRef<HTMLDivElement>(null);

  async function save() {
    const payload = loaded ? employeeChanges(loaded, form) : employeePayload(form);
    const errors = { ...employeeFormErrors(form, payload, Boolean(loaded)), ...unfinishedInputs(fieldsRef.current) };
    setFieldErrors(errors);
    const [firstField, firstError] = Object.entries(errors)[0] ?? [];
    // The date and number messages do not say which field they are about, and the field may be out of sight.
    const fieldName = firstField ? CHECKED_FIELD_NAMES[firstField] : undefined;
    setFormError(fieldName ? `${fieldName}: ${firstError}` : (firstError ?? ''));
    if (firstError) return;

    if (loaded && Object.keys(payload).length === 0) {
      onDone();
      return;
    }
    setSaving(true);
    try {
      const saved = loaded
        ? await updateEmployee.mutateAsync({ id: loaded.id, payload })
        : await createEmployee.mutateAsync(payload);
      showActionSuccess({ message: loaded ? 'Employee updated' : 'Employee added' });
      const sameName = sameNameMessage(saved);
      if (sameName) toast.warning(sameName, { duration: 12_000 });
      onDone();
    } catch (err: unknown) {
      const problem = employeeSaveProblem(err);
      setFieldErrors(problem.fieldErrors);
      setFormError(problem.message);
    } finally {
      setSaving(false);
    }
  }

  return (
    <div className="space-y-5">
      <div ref={fieldsRef}>
        <EmployeeFormFields form={form} setForm={setForm} employee={loaded} fieldErrors={fieldErrors} />
      </div>
      {/* Beside the button: on a long form a message at the top would be out of sight. */}
      <FormErrorBanner message={formError} />
      <div className="m-sticky-actions flex flex-wrap justify-end gap-2">
        {onCancel ? <Button variant="outline" onClick={onCancel} disabled={saving}>Cancel</Button> : null}
        <Button onClick={() => void save()} loading={saving} loadingLabel={loaded ? 'Saving…' : 'Adding…'}>
          {loaded ? 'Save changes' : 'Add Employee'}
        </Button>
      </div>
    </div>
  );
}

/** Loads the full record first: the list has no pay, bank, manager or address, and saving from it would lose them. */
export function EditEmployee({ id, ...editor }: { id: string; onDone: () => void; onCancel: () => void; onSavingChange: (saving: boolean) => void }) {
  const query = useEmployeeForEdit(id);
  return (
    <QueryState query={query} what="employee's details" rows={6} cols={2}>
      {(employee) => <EmployeeEditor key={employee.id} employee={employee} {...editor} />}
    </QueryState>
  );
}

import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { IdCard, Pencil, Plus, Eye } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, SearchInput, ConfirmDialog, CreatePageLayout, LoadingSkeleton, FormErrorBanner, EmptyState } from '@/components/shared';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
import { Input } from '@/components/ui/input';
import { Label } from '@/components/ui/label';
import { Textarea } from '@/components/ui/textarea';
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from '@/components/ui/select';
import {
  Sheet,
  SheetContent,
  SheetDescription,
  SheetHeader,
  SheetTitle,
} from '@/components/ui/sheet';
import {
  Table,
  TableBody,
  TableCell,
  TableHead,
  TableHeader,
  TableRow,
} from '@/components/ui/table';
import {
  loadEmployee,
  useEmployees,
  useEmployee,
  useCreateEmployee,
  useUpdateEmployee,
  useEmployeeDepartments,
  type Employee,
} from '@/hooks/use-employees';
import { useShops } from '@/hooks/use-shops';
import { getApiErrorMessage } from '@/lib/api-error';
import { getDuplicateRecordDetails, toastDuplicateRecordError } from '@/lib/duplicate-error';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { formErrorMessage, parseApiFieldErrors } from '@/lib/field-errors';

type StatusFilter = 'all' | 'active' | 'inactive';

type EmployeeForm = {
  employeeCode: string;
  name: string;
  email: string;
  phone: string;
  dateOfBirth: string;
  departmentId: string;
  designation: string;
  employmentType: string;
  joiningDate: string;
  exitDate: string;
  status: string;
  reportsToId: string;
  shopId: string;
  payType: string;
  basicSalary: string;
  bankAccountName: string;
  bankAccountNumber: string;
  bankIfsc: string;
  upiId: string;
  emergencyContact: string;
  address: string;
  notes: string;
};

const emptyForm = (): EmployeeForm => ({
  employeeCode: '',
  name: '',
  email: '',
  phone: '',
  dateOfBirth: '',
  departmentId: '',
  designation: '',
  employmentType: 'FULL_TIME',
  joiningDate: '',
  exitDate: '',
  status: 'ACTIVE',
  reportsToId: '',
  shopId: '',
  payType: 'MONTHLY',
  basicSalary: '',
  bankAccountName: '',
  bankAccountNumber: '',
  bankIfsc: '',
  upiId: '',
  emergencyContact: '',
  address: '',
  notes: '',
});

const EMPLOYMENT_TYPES = [
  { value: 'FULL_TIME', label: 'Full time' },
  { value: 'PART_TIME', label: 'Part time' },
  { value: 'CONTRACT', label: 'Contract' },
  { value: 'INTERN', label: 'Intern' },
];

const PAY_TYPES = [
  { value: 'MONTHLY', label: 'Per month' },
  { value: 'HOURLY', label: 'Per hour' },
];

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  ON_NOTICE: 'On notice',
  EXITED: 'Exited',
};

function stripOptional(value: string): string | undefined {
  const trimmed = value.trim();
  return trimmed === '' ? undefined : trimmed;
}

/** Empty → null so an edit can clear an optional field (undefined is dropped). */
function clearable(value: string): string | null {
  const trimmed = value.trim();
  return trimmed === '' ? null : trimmed;
}

function formFromEmployee(e: Employee): EmployeeForm {
  return {
    employeeCode: e.employeeCode ?? '',
    name: e.name ?? '',
    email: e.email ?? '',
    phone: e.phone ?? '',
    dateOfBirth: e.dateOfBirth ? String(e.dateOfBirth).slice(0, 10) : '',
    departmentId: e.department?.id ?? e.departmentId ?? '',
    designation: e.designation ?? '',
    employmentType: e.employmentType ?? 'FULL_TIME',
    joiningDate: e.joiningDate ? String(e.joiningDate).slice(0, 10) : '',
    exitDate: e.exitDate ? String(e.exitDate).slice(0, 10) : '',
    status: e.status ?? 'ACTIVE',
    reportsToId: e.reportsTo?.id ?? e.reportsToId ?? '',
    shopId: e.shop?.id ?? e.shopId ?? '',
    payType: e.payType ?? 'MONTHLY',
    basicSalary: e.basicSalary ?? '',
    bankAccountName: e.bankAccountName ?? '',
    bankAccountNumber: e.bankAccountNumber ?? '',
    bankIfsc: e.bankIfsc ?? '',
    upiId: e.upiId ?? '',
    emergencyContact: e.emergencyContact ?? '',
    address: e.address ?? '',
    notes: e.notes ?? '',
  };
}

function employeePayload(form: EmployeeForm): Record<string, unknown> {
  return {
    employeeCode: stripOptional(form.employeeCode),
    name: form.name.trim(),
    email: clearable(form.email),
    phone: clearable(form.phone),
    dateOfBirth: clearable(form.dateOfBirth),
    departmentId: form.departmentId || null,
    designation: clearable(form.designation),
    employmentType: form.employmentType,
    joiningDate: clearable(form.joiningDate),
    exitDate: clearable(form.exitDate),
    status: form.status,
    reportsToId: form.reportsToId || null,
    shopId: form.shopId || null,
    payType: form.payType,
    basicSalary: form.basicSalary.trim() === '' ? null : Number(form.basicSalary),
    bankAccountName: clearable(form.bankAccountName),
    bankAccountNumber: clearable(form.bankAccountNumber),
    bankIfsc: clearable(form.bankIfsc)?.toUpperCase() ?? null,
    upiId: clearable(form.upiId),
    emergencyContact: clearable(form.emergencyContact),
    address: clearable(form.address),
    notes: clearable(form.notes),
  };
}

/**
 * What an edit sends: the fields that differ from the loaded record, so a field nobody touched is never overwritten.
 * The manager always goes along, because an API without this fix clears a manager that is not sent.
 */
function employeeChanges(loaded: Employee, form: EmployeeForm): Record<string, unknown> {
  const before = employeePayload(formFromEmployee(loaded));
  return Object.fromEntries(
    Object.entries(employeePayload(form)).filter(([key, value]) => key === 'reportsToId' || value !== before[key]),
  );
}

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || '??';
}

function statusBadgeVariant(status: string | undefined): 'default' | 'secondary' | 'outline' {
  if (status === 'ACTIVE') return 'default';
  if (status === 'ON_NOTICE') return 'secondary';
  return 'outline';
}

/** One field of the form: label, input and the API's field error under it. */
function Field({
  label,
  error,
  hint,
  children,
  className,
}: {
  label: string;
  error?: string;
  hint?: string;
  children: React.ReactNode;
  className?: string;
}) {
  return (
    <div className={cn('space-y-1.5', className)}>
      <Label>{label}</Label>
      {children}
      {hint && !error ? <p className="text-xs text-muted-foreground">{hint}</p> : null}
      {error ? <p className="text-xs text-destructive">{error}</p> : null}
    </div>
  );
}

/** The shared form body: personal details, job details and pay & bank. */
function EmployeeFormFields({
  form,
  setForm,
  departments,
  shops,
  managers,
  fieldErrors,
  employeeCodeLocked,
}: {
  form: EmployeeForm;
  setForm: (next: EmployeeForm) => void;
  departments: { id: string; name: string }[];
  shops: { id: string; shopName: string }[];
  managers: { id: string; name: string; employeeCode: string }[];
  fieldErrors: Record<string, string>;
  employeeCodeLocked: boolean;
}) {
  const set = (key: keyof EmployeeForm, value: string) => setForm({ ...form, [key]: value });
  return (
    <div className="space-y-6">
      <section className="space-y-4">
        <h3 className="text-sm font-semibold">Personal details</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Full name" error={fieldErrors.name}>
            <Input value={form.name} onChange={(e) => set('name', e.target.value)} placeholder="Asha Rao" autoFocus />
          </Field>
          <Field label="Employee number" hint={employeeCodeLocked ? undefined : 'Leave blank to number automatically (EMP-00001 style)'} error={fieldErrors.employeeCode}>
            <Input value={form.employeeCode} onChange={(e) => set('employeeCode', e.target.value)} placeholder="EMP-00001" disabled={employeeCodeLocked} />
          </Field>
          <Field label="Email" error={fieldErrors.email}>
            <Input type="email" value={form.email} onChange={(e) => set('email', e.target.value)} placeholder="asha@company.com" />
          </Field>
          <Field label="Phone" error={fieldErrors.phone}>
            <Input value={form.phone} onChange={(e) => set('phone', e.target.value)} placeholder="+91 98000 00000" />
          </Field>
          <Field label="Date of birth" error={fieldErrors.dateOfBirth}>
            <Input type="date" value={form.dateOfBirth ?? ''} onChange={(e) => set('dateOfBirth', e.target.value)} />
          </Field>
          <Field label="Emergency contact" hint="Who to call, with their number" error={fieldErrors.emergencyContact}>
            <Input value={form.emergencyContact} onChange={(e) => set('emergencyContact', e.target.value)} placeholder="Ravi — +91 97000 00000" />
          </Field>
          <Field label="Address" className="sm:col-span-2" error={fieldErrors.address}>
            <Textarea rows={2} value={form.address} onChange={(e) => set('address', e.target.value)} />
          </Field>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-semibold">Job details</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Department" error={fieldErrors.departmentId}>
            <Select value={form.departmentId || 'none'} onValueChange={(v) => set('departmentId', v === 'none' ? '' : v)}>
              <SelectTrigger><SelectValue placeholder="No department" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No department</SelectItem>
                {departments.map((d) => (
                  <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Designation" error={fieldErrors.designation}>
            <Input value={form.designation} onChange={(e) => set('designation', e.target.value)} placeholder="Store supervisor" />
          </Field>
          <Field label="Employment type" error={fieldErrors.employmentType}>
            <Select value={form.employmentType} onValueChange={(v) => set('employmentType', v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {EMPLOYMENT_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Work location" error={fieldErrors.shopId}>
            <Select value={form.shopId || 'none'} onValueChange={(v) => set('shopId', v === 'none' ? '' : v)}>
              <SelectTrigger><SelectValue placeholder="Office / none" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">Office / none</SelectItem>
                {shops.map((s) => (
                  <SelectItem key={s.id} value={s.id}>{s.shopName}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Joining date" error={fieldErrors.joiningDate}>
            <Input type="date" value={form.joiningDate} onChange={(e) => set('joiningDate', e.target.value)} />
          </Field>
          <Field label="Last working day" hint="For staff leaving the company" error={fieldErrors.exitDate}>
            <Input type="date" value={form.exitDate} onChange={(e) => set('exitDate', e.target.value)} />
          </Field>
          <Field label="Reports to" hint="The manager, if any" error={fieldErrors.reportsToId}>
            <Select value={form.reportsToId || 'none'} onValueChange={(v) => set('reportsToId', v === 'none' ? '' : v)}>
              <SelectTrigger><SelectValue placeholder="No manager" /></SelectTrigger>
              <SelectContent>
                <SelectItem value="none">No manager</SelectItem>
                {managers.map((m) => (
                  <SelectItem key={m.id} value={m.id}>{m.name} · {m.employeeCode}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Status" error={fieldErrors.status}>
            <Select value={form.status} onValueChange={(v) => set('status', v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                <SelectItem value="ACTIVE">Active</SelectItem>
                <SelectItem value="ON_NOTICE">On notice</SelectItem>
                <SelectItem value="EXITED">Exited</SelectItem>
              </SelectContent>
            </Select>
          </Field>
        </div>
      </section>

      <section className="space-y-4">
        <h3 className="text-sm font-semibold">Pay &amp; bank</h3>
        <div className="grid gap-4 sm:grid-cols-2">
          <Field label="Pay basis" error={fieldErrors.payType}>
            <Select value={form.payType} onValueChange={(v) => set('payType', v)}>
              <SelectTrigger><SelectValue /></SelectTrigger>
              <SelectContent>
                {PAY_TYPES.map((t) => (
                  <SelectItem key={t.value} value={t.value}>{t.label}</SelectItem>
                ))}
              </SelectContent>
            </Select>
          </Field>
          <Field label="Basic pay" hint="Used when payroll arrives; change it any time" error={fieldErrors.basicSalary}>
            <Input type="number" min="0" step="0.01" value={form.basicSalary} onChange={(e) => set('basicSalary', e.target.value)} placeholder="35000" />
          </Field>
          <Field label="Bank account holder" error={fieldErrors.bankAccountName}>
            <Input value={form.bankAccountName} onChange={(e) => set('bankAccountName', e.target.value)} />
          </Field>
          <Field label="Account number" error={fieldErrors.bankAccountNumber}>
            <Input value={form.bankAccountNumber} onChange={(e) => set('bankAccountNumber', e.target.value)} />
          </Field>
          <Field label="IFSC code" error={fieldErrors.bankIfsc}>
            <Input value={form.bankIfsc} onChange={(e) => set('bankIfsc', e.target.value.toUpperCase())} placeholder="HDFC0000123" />
          </Field>
          <Field label="UPI id" error={fieldErrors.upiId}>
            <Input value={form.upiId} onChange={(e) => set('upiId', e.target.value)} placeholder="name@bank" />
          </Field>
          <Field label="Notes" className="sm:col-span-2" error={fieldErrors.notes}>
            <Textarea rows={2} value={form.notes} onChange={(e) => set('notes', e.target.value)} placeholder="Anything else worth keeping on record" />
          </Field>
        </div>
      </section>
    </div>
  );
}

/** Reports-to options are passed in by each view: the people already on the roster. */

export function EmployeesPage({ createOnly = false }: { createOnly?: boolean }) {
  return createOnly ? <EmployeesCreateView /> : <EmployeesListView />;
}

function EmployeesCreateView() {
  const navigate = useNavigate();
  const [form, setForm] = useState<EmployeeForm>(emptyForm);
  const [submitting, setSubmitting] = useState(false);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [formError, setFormError] = useState('');

  const { data: departments = [] } = useEmployeeDepartments();
  const { data: shops = [] } = useShops();
  const { data: staff = [] } = useEmployees({ state: 'active' });
  const managers = useMemo(
    () => staff.slice(0, 200).map((e) => ({ id: e.id, name: e.name, employeeCode: e.employeeCode })),
    [staff],
  );
  const createEmployee = useCreateEmployee();

  async function submit() {
    const name = form.name.trim();
    if (!name) {
      toast.error('Full name is required');
      return;
    }
    setSubmitting(true);
    setFieldErrors({});
    setFormError('');
    try {
      await createEmployee.mutateAsync(employeePayload(form) as never);
      showActionSuccess({ message: 'Employee added' });
      navigate('/employees');
    } catch (err: unknown) {
      const duplicate = getDuplicateRecordDetails(err);
      if (duplicate) {
        toastDuplicateRecordError(err, {
          navigate: (path, state) => navigate(path, { state }),
          fallback: 'Failed to add employee',
        });
        setFormError(getApiErrorMessage(err, 'Employee already exists'));
        return;
      }
      const errors = parseApiFieldErrors(err);
      setFieldErrors(errors);
      const message = formErrorMessage(errors) || getApiErrorMessage(err, 'Failed to add employee');
      setFormError(message);
      showActionError({ message, retry: () => void submit() });
    } finally {
      setSubmitting(false);
    }
  }

  return (
    <AppLayout>
      <CreatePageLayout title="Add employee" description="Add a person to your staff" backTo="/employees">
        <Card>
          <CardHeader>
            <CardTitle>Employee details</CardTitle>
          </CardHeader>
          <CardContent className="space-y-5">
            <FormErrorBanner message={formError} onRetry={() => void submit()} />
            <EmployeeFormFields
              form={form}
              setForm={setForm}
              departments={departments}
              shops={shops}
              managers={managers}
              fieldErrors={fieldErrors}
              employeeCodeLocked={false}
            />
            <Button onClick={() => void submit()} loading={submitting} loadingLabel="Adding…">
              Add Employee
            </Button>
          </CardContent>
        </Card>
      </CreatePageLayout>
    </AppLayout>
  );
}

function EmployeesListView() {
  const [recordParams, setRecordParams] = useSearchParams();
  const [search, setSearch] = useState(() => recordParams.get('search') ?? '');
  useEffect(() => { setSearch(recordParams.get('search') ?? ''); }, [recordParams]);
  const debouncedSearch = useDebouncedValue(search, 300);
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<Employee['status'] | 'all'>('all');
  const [stateFilter, setStateFilter] = useState<StatusFilter>('active');

  const { data: employees = [], isLoading, fetchNextPage, hasNextPage, isFetchingNextPage } = useEmployees({
    search: debouncedSearch,
    departmentId: departmentFilter === 'all' ? undefined : departmentFilter,
    status: statusFilter === 'all' ? undefined : statusFilter,
    state: stateFilter,
  });
  const { data: departments = [] } = useEmployeeDepartments();
  const { data: shops = [] } = useShops();
  const createEmployee = useCreateEmployee();
  const updateEmployee = useUpdateEmployee();

  const [sheetOpen, setSheetOpen] = useState(false);
  const [editing, setEditing] = useState<Employee | null>(null);
  const [viewing, setViewing] = useState<Employee | null>(null);
  const [form, setForm] = useState<EmployeeForm>(emptyForm);
  const [fieldErrors, setFieldErrors] = useState<Record<string, string>>({});
  const [saving, setSaving] = useState(false);
  const [openingId, setOpeningId] = useState<string | null>(null);
  /** Counts the opened forms, so a record that loads late cannot replace the form opened after it. */
  const formOpened = useRef(0);
  const [deactivateTarget, setDeactivateTarget] = useState<Employee | null>(null);

  const linkedEmployee = useEmployee(recordParams.get('record') ?? '', !!recordParams.get('record'));
  useEffect(() => {
    // Only when the record the URL names is not the one shown already (the data object is new each query).
    if (linkedEmployee.data?.id && linkedEmployee.data.id !== viewing?.id) setViewing(linkedEmployee.data);
  }, [linkedEmployee.data, viewing?.id]);
  useEffect(() => { if (linkedEmployee.isError) toast.error('This employee record is unavailable or you do not have access.'); }, [linkedEmployee.isError]);

  const detail = useEmployee(viewing?.id ?? '', !!viewing && !editing);
  const shown: Employee | null = detail.data ?? viewing ?? null;

  const stats = useMemo(() => {
    const active = employees.filter((e) => e.isActive && e.status !== 'EXITED').length;
    const onNotice = employees.filter((e) => e.status === 'ON_NOTICE').length;
    return { total: employees.length, active, onNotice };
  }, [employees]);

  const reportsTo = useMemo(() => {
    const options = employees.slice(0, 200).map((e) => ({ id: e.id, name: e.name, employeeCode: e.employeeCode }));
    const manager = editing?.reportsTo;
    return manager && !options.some((o) => o.id === manager.id) ? [manager, ...options] : options;
  }, [employees, editing]);

  function openCreate() {
    formOpened.current += 1;
    setOpeningId(null);
    setEditing(null);
    setForm(emptyForm());
    setFieldErrors({});
    setSheetOpen(true);
  }

  async function openEdit(id: string) {
    const opening = (formOpened.current += 1);
    setOpeningId(id);
    try {
      const employee = await loadEmployee(id);
      if (opening !== formOpened.current) return;
      setEditing(employee);
      setForm(formFromEmployee(employee));
      setFieldErrors({});
      setSheetOpen(true);
    } catch (err: unknown) {
      if (opening === formOpened.current) showActionError({ message: getApiErrorMessage(err, 'Could not open this employee. Try again.') });
    } finally {
      if (opening === formOpened.current) setOpeningId(null);
    }
  }

  function openView(e: Employee) {
    setViewing(e);
    setEditing(null);
    setRecordParams({ record: e.id }, { replace: true });
  }

  function closeView() {
    setViewing(null);
    if (recordParams.get('record')) setRecordParams({}, { replace: true });
  }

  async function onSave() {
    const name = form.name.trim();
    if (!name) {
      toast.error('Full name is required');
      return;
    }
    setSaving(true);
    try {
      if (editing) {
        await updateEmployee.mutateAsync({ id: editing.id, payload: employeeChanges(editing, form) as never });
        showActionSuccess({ message: 'Employee updated' });
      } else {
        await createEmployee.mutateAsync(employeePayload(form) as never);
        showActionSuccess({ message: 'Employee added' });
      }
      setSheetOpen(false);
      setEditing(null);
    } catch (err: unknown) {
      const duplicate = getDuplicateRecordDetails(err);
      if (duplicate) {
        toastDuplicateRecordError(err, { fallback: 'Failed to save employee' });
        setFieldErrors({ name: 'Already exists in this organisation' });
        return;
      }
      const errors = parseApiFieldErrors(err);
      setFieldErrors(errors);
      showActionError({ message: formErrorMessage(errors) || getApiErrorMessage(err, 'Failed to save employee') });
    } finally {
      setSaving(false);
    }
  }

  async function onDeactivate() {
    if (!deactivateTarget) return;
    try {
      await updateEmployee.mutateAsync({ id: deactivateTarget.id, payload: { isActive: false } });
      showActionSuccess({ message: 'Employee archived' });
      setDeactivateTarget(null);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Failed to archive employee') });
    }
  }

  return (
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 sm:p-6">
        <PageHeader
          title="Employees"
          description="Your staff and their details. Payroll can use this master once it arrives."
        >
          <SearchInput
            className="w-full sm:w-72"
            placeholder="Search name, number, email or phone"
            value={search}
            onChange={setSearch}
            ariaLabel="Search employees"
          />
          <Button onClick={openCreate}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add employee
          </Button>
        </PageHeader>

        <div className="grid gap-3 sm:grid-cols-3">
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">On the roster</CardTitle></CardHeader>
            <CardContent><span className="text-2xl font-semibold tabular-nums">{stats.active}</span></CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">On notice</CardTitle></CardHeader>
            <CardContent><span className="text-2xl font-semibold tabular-nums">{stats.onNotice}</span></CardContent>
          </Card>
          <Card>
            <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">In this list</CardTitle></CardHeader>
            <CardContent><span className="text-2xl font-semibold tabular-nums">{stats.total}</span></CardContent>
          </Card>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
            <SelectTrigger className="w-52"><SelectValue placeholder="All departments" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as Employee['status'] | 'all')}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="ON_NOTICE">On notice</SelectItem>
              <SelectItem value="EXITED">Exited</SelectItem>
            </SelectContent>
          </Select>
          <Select value={stateFilter} onValueChange={(v) => setStateFilter(v as StatusFilter)}>
            <SelectTrigger className="w-40"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active rows</SelectItem>
              <SelectItem value="inactive">Archived rows</SelectItem>
              <SelectItem value="all">All rows</SelectItem>
            </SelectContent>
          </Select>
        </div>

        {isLoading ? (
          <LoadingSkeleton />
        ) : employees.length === 0 ? (
          <EmptyState
            icon={IdCard}
            title={debouncedSearch ? 'No employee matches the search' : 'No employees yet'}
            description={debouncedSearch ? 'Try a different name, number or phone.' : 'Add your first employee to start the staff record.'}
            action={!debouncedSearch ? (
              <Button onClick={openCreate}>
                <Plus className="h-4 w-4" aria-hidden="true" />
                Add employee
              </Button>
            ) : undefined}
          />
        ) : (
          <Card>
            <CardContent className="px-0">
              <Table>
                <TableHeader>
                  <TableRow>
                    <TableHead>Employee</TableHead>
                    <TableHead>Department</TableHead>
                    <TableHead className="hidden sm:table-cell">Designation</TableHead>
                    <TableHead className="hidden md:table-cell">Joined</TableHead>
                    <TableHead>Status</TableHead>
                    <TableHead className="text-right">Actions</TableHead>
                  </TableRow>
                </TableHeader>
                <TableBody>
                  {employees.map((e) => (
                    <TableRow
                      key={e.id}
                      data-testid={`employee-${e.employeeCode}`}
                      className={cn(!e.isActive && 'opacity-60')}
                    >
                      <TableCell>
                        <button type="button" className="flex items-center gap-2 text-left" onClick={() => openView(e)}>
                          <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-medium">
                            {initialsOf(e.name)}
                          </span>
                          <span>
                            <span className="block text-sm font-medium">{e.name}</span>
                            <span className="block text-xs text-muted-foreground">{e.employeeCode}</span>
                          </span>
                        </button>
                      </TableCell>
                      <TableCell className="text-sm">{e.department?.name ?? '—'}</TableCell>
                      <TableCell className="hidden text-sm sm:table-cell">{e.designation ?? '—'}</TableCell>
                      <TableCell className="hidden text-sm md:table-cell">
                        {e.joiningDate ? String(e.joiningDate).slice(0, 10) : '—'}
                      </TableCell>
                      <TableCell>
                        <Badge variant={statusBadgeVariant(e.status)}>{STATUS_LABEL[e.status ?? 'ACTIVE']}</Badge>
                        {!e.isActive && <Badge variant="outline" className="ml-1">Archived</Badge>}
                      </TableCell>
                      <TableCell className="text-right">
                        <Button variant="ghost" size="icon" aria-label={`View ${e.name}`} onClick={() => openView(e)}>
                          <Eye className="h-4 w-4" />
                        </Button>
                        <Button variant="ghost" size="icon" aria-label={`Edit ${e.name}`} loading={openingId === e.id} onClick={() => void openEdit(e.id)}>
                          <Pencil className="h-4 w-4" />
                        </Button>
                      </TableCell>
                    </TableRow>
                  ))}
                </TableBody>
              </Table>
              {hasNextPage && (
                <div className="flex justify-center py-3">
                  <Button variant="outline" size="sm" onClick={() => void fetchNextPage()} loading={isFetchingNextPage} loadingLabel="Loading…">
                    Load more
                  </Button>
                </div>
              )}
            </CardContent>
          </Card>
        )}

        <Sheet open={sheetOpen} onOpenChange={(open) => { setSheetOpen(open); if (!open) setEditing(null); }}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
            <SheetHeader>
              <SheetTitle>{editing ? 'Edit employee' : 'Add employee'}</SheetTitle>
              <SheetDescription>
                {editing ? 'Change the details of this employee.' : 'Add a person to your staff. The employee number is automatic unless you type one.'}
              </SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-6">
              <EmployeeFormFields
                form={form}
                setForm={setForm}
                departments={departments.map((d) => ({ id: d.id, name: d.name }))}
                shops={shops.map((s) => ({ id: s.id, shopName: s.shopName }))}
                managers={reportsTo}
                fieldErrors={fieldErrors}
                employeeCodeLocked={Boolean(editing)}
              />
              <div className="mt-5 flex justify-end gap-2">
                <Button variant="outline" onClick={() => setSheetOpen(false)}>Cancel</Button>
                <Button onClick={() => void onSave()} loading={saving} loadingLabel="Saving…">
                  {editing ? 'Save changes' : 'Add Employee'}
                </Button>
              </div>
            </div>
          </SheetContent>
        </Sheet>

        {shown && !editing && (
          <Sheet open onOpenChange={(open) => { if (!open) closeView(); }}>
            <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
              <SheetHeader>
                <SheetTitle>{shown.name}</SheetTitle>
                <SheetDescription>{shown.employeeCode} · {STATUS_LABEL[shown.status ?? 'ACTIVE']}</SheetDescription>
              </SheetHeader>
              <div className="space-y-4 px-4 pb-6 text-sm" data-testid="employee-detail">
                <div className="flex gap-2">
                  <Button variant="outline" size="sm" loading={openingId === shown.id} onClick={() => void openEdit(shown.id)}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    Edit
                  </Button>
                  <Button variant="ghost" size="sm" onClick={closeView}>Close</Button>
                </div>
                <div className="grid grid-cols-2 gap-x-4 gap-y-2">
                  <Detail label="Department" value={shown.department?.name} />
                  <Detail label="Designation" value={shown.designation} />
                  <Detail label="Employment type" value={EMPLOYMENT_TYPES.find((t) => t.value === shown.employmentType)?.label} />
                  <Detail label="Work location" value={shown.shop?.shopName} />
                  <Detail label="Joined" value={shown.joiningDate ? String(shown.joiningDate).slice(0, 10) : undefined} />
                  <Detail label="Last working day" value={shown.exitDate ? String(shown.exitDate).slice(0, 10) : undefined} />
                  <Detail label="Reports to" value={shown.reportsTo ? `${shown.reportsTo.name} (${shown.reportsTo.employeeCode})` : undefined} />
                  <Detail label="Email" value={shown.email} />
                  <Detail label="Phone" value={shown.phone} />
                  <Detail label="Emergency contact" value={shown.emergencyContact} />
                  <Detail label="Pay basis" value={PAY_TYPES.find((t) => t.value === shown.payType)?.label} />
                  <Detail label="Basic pay" value={shown.basicSalary ? String(shown.basicSalary) : undefined} />
                  <Detail label="Bank account" value={shown.bankAccountNumber ? `${shown.bankIfsc ?? ''} ·····${String(shown.bankAccountNumber).slice(-4)}` : undefined} />
                  <Detail label="UPI id" value={shown.upiId} />
                  <Detail label="Linked login" value={shown.user ? `${shown.user.name} (${shown.user.email})` : 'None'} />
                </div>
                {shown.notes && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">Notes</p>
                    <p className="mt-1 whitespace-pre-wrap">{shown.notes}</p>
                  </div>
                )}
                {!shown.isActive && (
                  <Button variant="outline" size="sm" onClick={() => setDeactivateTarget(shown)}>
                    Archive this record
                  </Button>
                )}
              </div>
            </SheetContent>
          </Sheet>
        )}

        <ConfirmDialog
          open={!!deactivateTarget}
          onOpenChange={(open) => { if (!open) setDeactivateTarget(null); }}
          title={`Archive ${deactivateTarget?.name}?`}
          description="The record stays in this list's archived view and still blocks its employee number and name."
          confirmLabel="Archive"
          variant="destructive"
          onConfirm={() => void onDeactivate()}
        />
      </div>
    </AppLayout>
  );
}

function Detail({ label, value }: { label: string; value?: string | null }) {
  return (
    <div>
      <p className="text-xs font-medium text-muted-foreground">{label}</p>
      <p className="mt-0.5">{value ?? '—'}</p>
    </div>
  );
}

export default EmployeesPage;

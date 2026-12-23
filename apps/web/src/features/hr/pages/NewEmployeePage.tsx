import { useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { useHr, useHrSave } from '../api/hooks';
import { formatDate } from '../data/dates';
import type { Employee, EmployeeForm, EmployeeStatus } from '../data/types';
import { useMe } from '../me';
import { Banner, Button, Card, EmptyState } from '../ui/basics';
import { Modal, Success } from '../ui/dialogs';
import { DateField, SelectField, TextArea, TextField } from '../ui/fields';
import { HrIcon } from '../ui/icons';
import { Loaded, PageHeader } from '../ui/page';
import { DEPARTMENTS, EMPLOYMENT_TYPES, PAY_BASES, STATUSES } from './employee-options';

const BLANK: EmployeeForm = {
  name: '', email: '', phone: '', birthDate: '', emergencyContact: '', address: '',
  department: 'Sales', designation: '', employmentType: 'Full time', shopId: 'anna-nagar', reportsTo: '', status: 'active', joined: '',
  payBasis: 'Per month', basicPay: '', accountHolder: '', accountNumber: '', ifsc: '', upi: '',
};
const NOBODY = 'nobody';

/** New employee, and with `?edit=EMP-00011` the same form for one who is already there. */
export function NewEmployeePage() {
  const [params] = useSearchParams();
  const edit = params.get('edit');
  const employees = useHr('employees');
  const nextId = useHr('nextEmployeeId');
  const [saved, setSaved] = useState<Employee | null>(null);
  return (
    <Loaded query={employees}>
      {(all) => (
        <Loaded query={nextId}>
          {(id) => {
            const employee = all.find((item) => item.id === edit);
            if (edit && !employee) return <EmptyState icon="people" title="This employee is not on the roster" body="The link may be old. Look them up in Employees." />;
            /* The number is taken once the record is saved, so the confirmation keeps the form it belongs to. */
            return (
              <>
                <EmployeeFormPage key={edit ?? 'new'} employee={employee} number={employee?.id ?? saved?.id ?? id} all={all} onSaved={setSaved} />
                {saved && <SavedDialog employee={saved} />}
              </>
            );
          }}
        </Loaded>
      )}
    </Loaded>
  );
}

function SavedDialog({ employee }: { employee: Employee }) {
  const navigate = useNavigate();
  const close = () => navigate('/hr/employees');
  return (
    <Modal plain title="Employee saved" onClose={close}>
      <Success title="Employee saved" body={`${employee.name} is on the server. Send the phone app invitation from their page when you are ready.`} reference={employee.id} />
      <Button onClick={() => navigate(`/hr/employees?open=${employee.id}`)}>Open their page</Button>
    </Modal>
  );
}

type FormPageProps = { employee: Employee | undefined; number: string; all: Employee[]; onSaved: (employee: Employee) => void };

function EmployeeFormPage({ employee, number, all, onSaved }: FormPageProps) {
  const { today } = useMe();
  const navigate = useNavigate();
  const shops = useHr('shops');
  const save = useHrSave('saveEmployee');
  const [form, setForm] = useState<EmployeeForm>(() => (employee ? { ...employee } : { ...BLANK, joined: today }));
  const set = <K extends keyof EmployeeForm>(key: K) => (value: EmployeeForm[K]) => { save.reset(); setForm((now) => ({ ...now, [key]: value })); };
  const text = (key: Exclude<keyof EmployeeForm, 'status'>) => ({ value: form[key], onChange: set(key) });
  const firstName = form.name.trim().split(' ')[0];
  const title = employee ? `Edit ${employee.name}` : 'New employee';

  return (
    <form
      noValidate
      className="contents"
      onSubmit={(event) => { event.preventDefault(); save.mutate({ id: employee?.id, form }, { onSuccess: onSaved }); }}
    >
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: title }]}
        title={title}
        subtitle="Only the full name is required. The rest can be filled in later."
        actions={(
          <>
            <Button look="secondary" disabled={save.busy} onClick={() => navigate('/hr/employees')}>Cancel</Button>
            <Button type="submit" busy={save.busy && 'Saving'} disabled={save.blocked}>Save employee</Button>
          </>
        )}
      />
      {save.blocked && <Banner tone="danger" title="The employee was not saved" message="Full name is needed." />}
      <div className="flex items-start gap-5">
        <div className="flex min-w-0 flex-[1.52] flex-col gap-5">
          <Card className="grid grid-cols-2 gap-4 p-5">
            <h2 className="hr-headline col-span-2">Personal details</h2>
            <TextField label="Full name" required placeholder="Full name" autoComplete="off" {...text('name')} error={save.fieldError('name')} />
            <TextField label="Employee number" readOnly value={number} helper="Set automatically." />
            <TextField label="Email" type="email" placeholder="Enter email" autoComplete="off" {...text('email')} />
            <TextField label="Phone" type="tel" placeholder="+91 90000 00000" autoComplete="off" {...text('phone')} />
            <DateField label="Date of birth" display={form.birthDate && formatDate(form.birthDate)} {...text('birthDate')} />
            <TextField label="Emergency contact" placeholder="Name and phone" autoComplete="off" {...text('emergencyContact')} />
            <TextArea label="Address" placeholder="Enter address" className="col-span-2" {...text('address')} />
          </Card>
          <Card className="grid grid-cols-2 gap-4 p-5">
            <h2 className="hr-headline col-span-2">Pay and bank</h2>
            <SelectField label="Pay basis" options={PAY_BASES} {...text('payBasis')} />
            <TextField label="Basic pay" inputMode="decimal" placeholder="0" helper="Rupees." {...text('basicPay')} />
            <TextField label="Bank account holder" placeholder="Name on the account" autoComplete="off" {...text('accountHolder')} />
            <TextField label="Account number" inputMode="numeric" placeholder="Enter account number" autoComplete="off" {...text('accountNumber')} />
            <TextField label="IFSC code" placeholder="Enter IFSC code" autoComplete="off" {...text('ifsc')} />
            <TextField label="UPI id" placeholder="Enter UPI id" autoComplete="off" {...text('upi')} />
          </Card>
        </div>
        <div className="flex min-w-0 flex-1 flex-col gap-5">
          <Card className="flex flex-col gap-4 p-5">
            <h2 className="hr-headline">Job details</h2>
            <SelectField label="Department" options={DEPARTMENTS} {...text('department')} />
            <TextField label="Designation" placeholder="Enter designation" {...text('designation')} />
            <SelectField label="Employment type" options={EMPLOYMENT_TYPES} {...text('employmentType')} />
            <SelectField label="Work location" options={(shops.data ?? []).map((shop) => ({ value: shop.id, label: shop.name }))} {...text('shopId')} />
            <SelectField
              label="Reports to"
              value={form.reportsTo || NOBODY}
              onChange={(value) => set('reportsTo')(value === NOBODY ? '' : value)}
              options={[{ value: NOBODY, label: 'Nobody' }, ...all.filter((item) => item.id !== employee?.id).map((item) => ({ value: item.id, label: item.name }))]}
            />
            <SelectField label="Status" options={STATUSES} value={form.status} onChange={(value) => set('status')(value as EmployeeStatus)} />
            <DateField label="Joining date" display={form.joined && formatDate(form.joined)} {...text('joined')} />
          </Card>
          <Card className="p-5">
            <h2 className="hr-headline">After saving</h2>
            <p className="hr-sub mt-3 flex items-start gap-2 text-hr-muted">
              <HrIcon name="smartphone" size={18} className="shrink-0 text-hr-accent" />
              Invite {firstName || 'them'} to the phone app with their mobile number, so they can check in.
            </p>
          </Card>
        </div>
      </div>
    </form>
  );
}

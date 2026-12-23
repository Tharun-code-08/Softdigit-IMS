import { useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { useHr, useHrSave } from '../api/hooks';
import { formatDate } from '../data/dates';
import type { Employee } from '../data/types';
import { Badge, Banner, Button, ButtonLink, DetailList, DetailRow, EmptyState, Tile } from '../ui/basics';
import { CancelButton, Drawer, Modal, RowMenu } from '../ui/dialogs';
import { SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, Pagination, PersonCell, usePages, type Column } from '../ui/table';
import { useParam } from '../ui/use-param';
import { DEPARTMENTS } from './employee-options';
import { exportCsv, matches, people, SearchBox } from './shared';

const STATUS_OPTIONS = [{ value: 'any', label: 'Any status' }, { value: 'active', label: 'Active' }, { value: 'notice', label: 'On notice' }];
const ROW_OPTIONS = [{ value: 'current', label: 'Active' }, { value: 'archived', label: 'Archived' }, { value: 'all', label: 'All' }];

export function EmployeesPage() {
  const navigate = useNavigate();
  const employees = useHr('employees');
  const [search, setSearch] = useParam('q');
  const [department, setDepartment] = useParam('department', 'all');
  const [status, setStatus] = useParam('status', 'any');
  const [rowsShown, setRowsShown] = useParam('rows', 'current');
  const [open, setOpen] = useParam('open');
  const [invite, setInvite] = useParam('invite');
  const [selected, setSelected] = useState<ReadonlySet<string>>(new Set());

  const all = employees.data ?? [];
  const shown = all.filter((employee) =>
    [employee.name, employee.id, employee.email, employee.phone].some((text) => matches(text, search))
    && (department === 'all' || employee.department === department)
    && (status === 'any' || employee.status === status)
    && (rowsShown === 'all' || (employee.status === 'archived') === (rowsShown === 'archived')));
  const pager = usePages(shown);
  const openEmployee = all.find((employee) => employee.id === open);
  const filtered = Boolean(search) || department !== 'all' || status !== 'any' || rowsShown !== 'current';
  const onRoster = all.filter((employee) => employee.status !== 'archived');
  const onNotice = all.filter((employee) => employee.status === 'notice').length;
  const clear = () => navigate('/hr/employees');
  const keep = (set: (value: string | null) => void, usual: string) => (value: string) => set(value === usual ? null : value);

  const columns: Column<Employee>[] = [
    { key: 'name', header: 'Employee', sortBy: (row) => row.name, cell: (row) => <PersonCell name={row.name} sub={row.id} onOpen={() => setOpen(row.id)} /> },
    { key: 'department', header: 'Department', width: 130, cell: (row) => <span className="text-hr-muted">{row.department}</span> },
    { key: 'designation', header: 'Designation', width: 190, cell: (row) => row.designation || 'None' },
    { key: 'joined', header: 'Joined', width: 110, cell: (row) => <span className="text-hr-muted">{row.joined ? formatDate(row.joined) : 'None'}</span> },
    { key: 'status', header: 'Status', width: 120, cell: (row) => <Badge status={row.status} /> },
    { key: 'access', header: 'App access', width: 150, cell: (row) => <Badge status={row.access} /> },
    {
      key: 'actions', header: <span className="sr-only">Actions</span>, width: 44,
      cell: (row) => (
        <RowMenu
          name={row.name}
          items={[
            { label: 'Open', icon: 'eye', onSelect: () => setOpen(row.id) },
            { label: 'Edit', icon: 'edit', onSelect: () => navigate(`/hr/employees/new?edit=${row.id}`) },
            ...(row.access === 'using' ? [] : [{ label: row.access === 'invited' ? 'Invite again' : 'Invite to the app', icon: 'smartphone' as const, onSelect: () => setInvite(row.id) }]),
          ]}
        />
      ),
    },
  ];

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees' }]}
        title="Employees"
        subtitle="The employee master. Shifts, leave and pay all hang off these records."
        actions={(
          <>
            <Button look="secondary" icon="smartphone" onClick={() => setInvite('choose')}>Invite to the app</Button>
            <ButtonLink icon="plus" to="/hr/employees/new">Add employee</ButtonLink>
          </>
        )}
      />
      {!filtered && all.length > 0 && (
        <div className="flex gap-4">
          <Tile title="On the roster" value={onRoster.length} caption={people(onRoster.length)} icon="people" to="/hr/employees" />
          <Tile title="On notice" value={onNotice} caption={people(onNotice)} icon="logout" to="/hr/employees?status=notice" />
          <Tile title="In this list" value={shown.length} caption={people(shown.length)} icon="filter" />
        </div>
      )}
      <div className="flex items-center gap-3">
        <SearchBox value={search} onChange={setSearch} placeholder="Search name, number, email or phone" className="w-[390px]" />
        <SelectField label="Department" hideLabel value={department} onChange={keep(setDepartment, 'all')} options={[{ value: 'all', label: 'All departments' }, ...DEPARTMENTS]} className="w-[190px]" />
        <SelectField label="Status" hideLabel value={status} onChange={keep(setStatus, 'any')} options={STATUS_OPTIONS} className="w-[160px]" />
        <SelectField label="Rows" hideLabel value={rowsShown} onChange={keep(setRowsShown, 'current')} options={ROW_OPTIONS} className="w-[140px]" />
        <Button
          look="secondary"
          size="small"
          icon="download"
          className="ml-auto"
          onClick={() => exportCsv('employees', selected.size ? shown.filter((employee) => selected.has(employee.id)) : shown, [
            { header: 'Employee number', value: (row) => row.id },
            { header: 'Name', value: (row) => row.name },
            { header: 'Department', value: (row) => row.department },
            { header: 'Designation', value: (row) => row.designation },
            { header: 'Joined', value: (row) => row.joined },
            { header: 'Status', value: (row) => row.status },
            { header: 'App access', value: (row) => row.access },
          ])}
        >
          Export
        </Button>
      </div>
      <Loaded query={employees}>
        {() => (shown.length > 0 ? (
          <DataTable
            caption="Employees"
            columns={columns}
            rows={pager.rows}
            rowKey={(row) => row.id}
            onOpen={(row) => setOpen(row.id)}
            selection={{ keys: selected, onChange: setSelected, labelOf: (key) => all.find((employee) => employee.id === key)?.name ?? key }}
          >
            <Pagination pager={pager} />
          </DataTable>
        ) : all.length === 0 ? (
          <EmptyState icon="people" title="No employees yet" body="Add your first employee to start building the roster." />
        ) : (
          <EmptyState icon="people" title="No employee matches the search" body="Check the spelling, or clear the search and filters." action={<Button look="secondary" size="small" onClick={clear}>Clear the search and filters</Button>} />
        ))}
      </Loaded>
      {openEmployee && !invite && <EmployeeDrawer employee={openEmployee} all={all} onClose={() => setOpen(null)} />}
      {invite && employees.data && <InviteDialog employees={all} chosen={invite === 'choose' ? '' : invite} onClose={() => setInvite(null)} />}
    </>
  );
}

function EmployeeDrawer({ employee, all, onClose }: { employee: Employee; all: Employee[]; onClose: () => void }) {
  const shops = useHr('shops');
  const text = (value: string) => value || 'None';
  return (
    <Drawer
      title={employee.name}
      subtitle={[employee.id, employee.designation].filter(Boolean).join('. ')}
      onClose={onClose}
      footer={<><Button look="secondary" onClick={onClose}>Close</Button><ButtonLink icon="edit" to={`/hr/employees/new?edit=${employee.id}`}>Edit</ButtonLink></>}
    >
      <div className="flex gap-2"><Badge status={employee.status} /><Badge status={employee.access} /></div>
      <h3 className="hr-headline">Personal details</h3>
      <DetailList>
        <DetailRow label="Email">{text(employee.email)}</DetailRow>
        <DetailRow label="Phone">{text(employee.phone)}</DetailRow>
        <DetailRow label="Date of birth">{employee.birthDate ? formatDate(employee.birthDate) : 'None'}</DetailRow>
        <DetailRow label="Emergency contact">{text(employee.emergencyContact)}</DetailRow>
      </DetailList>
      <h3 className="hr-headline">Job details</h3>
      <DetailList>
        <DetailRow label="Department">{employee.department}</DetailRow>
        <DetailRow label="Employment type">{employee.employmentType}</DetailRow>
        <DetailRow label="Work location">{shops.data?.find((shop) => shop.id === employee.shopId)?.name ?? 'None'}</DetailRow>
        <DetailRow label="Reports to">{all.find((item) => item.id === employee.reportsTo)?.name ?? 'Nobody'}</DetailRow>
        <DetailRow label="Joining date">{employee.joined ? formatDate(employee.joined) : 'None'}</DetailRow>
      </DetailList>
      <h3 className="hr-headline">Pay and bank</h3>
      <DetailList>
        <DetailRow label="Pay basis">{employee.payBasis}</DetailRow>
        <DetailRow label="Account number">{employee.accountNumber ? `Ends in ${employee.accountNumber.replace(/\s/g, '').slice(-4)}` : 'None'}</DetailRow>
        <DetailRow label="Linked login">{employee.access === 'using' ? text(employee.email) : 'None'}</DetailRow>
      </DetailList>
    </Drawer>
  );
}

const ROLES = [{ value: 'Employee', label: 'Employee' }, { value: 'Manager', label: 'Manager' }];

function InviteDialog({ employees, chosen, onClose }: { employees: Employee[]; chosen: string; onClose: () => void }) {
  const shops = useHr('shops');
  const invite = useHrSave('inviteToApp', { done: 'Invitation sent' });
  const [id, setId] = useState(chosen);
  const employee = employees.find((item) => item.id === id);
  const [phone, setPhone] = useState(employee?.phone ?? '');
  const [role, setRole] = useState('Employee');
  const [shopId, setShopId] = useState(employee?.shopId ?? 'anna-nagar');
  const choose = (next: string) => {
    const person = employees.find((item) => item.id === next);
    invite.reset();
    setId(next);
    setPhone(person?.phone ?? '');
    setShopId(person?.shopId ?? shopId);
  };
  return (
    <Modal
      title="Invite to the phone app"
      subtitle={employee ? `${employee.name}, ${employee.id}` : 'Choose who to invite'}
      busy={invite.busy}
      onClose={onClose}
      onSubmit={() => employee && invite.mutate({ employeeId: employee.id, phone, role, shopId }, { onSuccess: onClose })}
      footer={<><CancelButton busy={invite.busy} onClick={onClose} /><Button type="submit" busy={invite.busy && 'Sending'} disabled={!employee || invite.blocked}>Send invitation</Button></>}
    >
      {!chosen && (
        <SelectField label="Employee" placeholder="Choose a person" value={id} onChange={choose} options={employees.filter((item) => item.access !== 'using' && item.status !== 'archived').map((item) => ({ value: item.id, label: item.name }))} />
      )}
      <TextField label="Mobile number" type="tel" leading="phone" placeholder="+91 90000 00000" helper="A code is sent to this number when they sign in." value={phone} onChange={(value) => { invite.reset(); setPhone(value); }} error={invite.fieldError('phone')} />
      <div className="grid grid-cols-2 gap-4">
        <SelectField label="Role" value={role} onChange={setRole} options={ROLES} />
        <SelectField label="Shop" value={shopId} onChange={setShopId} options={(shops.data ?? []).map((shop) => ({ value: shop.id, label: shop.name }))} />
      </div>
      <Banner tone="info" title="The invitation works for 72 hours" message="They accept it in the app after signing in with this number." />
    </Modal>
  );
}

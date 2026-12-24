import { useCallback, useEffect, useState } from 'react';
import { useNavigate, useSearchParams } from 'react-router-dom';
import { formatDate } from '@/pages/accounting/format-date';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { fetchAllEmployees, tellExported, useEmployeeDepartments, useEmployees, useEmployeeSummary, type Employee } from '@/hooks/use-employees';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { useStaffLoginsAvailable, useStaffLoginsOf } from '@/hooks/use-staff-logins';
import { showActionError } from '@/lib/action-feedback';
import { getApiErrorMessage } from '@/lib/api-error';
import { downloadCsv, toCsv } from '@/lib/csv';
import { checkExportAllowed } from '@/lib/export-gate';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { useHrCan } from '../door/use-hr-can';
import { Badge, Button, ButtonLink, EmptyState, LoadProblem, Tile } from '../ui/basics';
import { RowMenu, type MenuItem } from '../ui/dialogs';
import { Checkbox, SelectField, TextField } from '../ui/fields';
import { Loaded, PageHeader } from '../ui/page';
import { DataTable, PersonCell, type Column } from '../ui/table';
import { APP_ACCESS } from './app-access';
import { EMPLOYEE_STATUS, EMPLOYEE_STATUSES } from './employee-status';
import { FROM_HR } from './form-link';
import { INVITE_LIMIT, InviteDialog, type PersonToInvite } from './InviteDialog';

const ALL = 'all';
const ROWS = [{ value: 'active', label: 'Active rows' }, { value: 'inactive', label: 'Archived rows' }, { value: 'all', label: 'All rows' }] as const;
const people = (count: number | undefined) => (count === 1 ? 'person' : 'people');

export function EmployeesPage() {
  const navigate = useNavigate();
  const user = useAuthStore((s) => s.user);
  const canChange = hasPermission(user, 'employee:write');
  const canEdit = useHrCan().changePeople && canChange;
  // What was loaded once stays there, also for somebody who may not change anything any more.
  const hasImport = !!useHrSettings(canEdit).data;
  const canImport = canEdit && hasImport;
  const canInvite = useStaffLoginsAvailable(canChange) === true;
  // Search and filters are in the address, so Back from an employee leads to the same list.
  const [params, setParams] = useSearchParams();
  const inAddress = params.get('search') ?? '';
  const [search, setSearch] = useState(inAddress);
  const debouncedSearch = useDebouncedValue(search, 300);
  const [searched, setSearched] = useState(inAddress);
  // A search that came with a new address (a link, Back) replaces the typed one.
  if (inAddress !== searched) {
    setSearched(inAddress);
    if (inAddress !== debouncedSearch) setSearch(inAddress);
  }
  const setFilter = useCallback((name: string, value: string) => {
    setParams((current) => {
      const next = new URLSearchParams(current);
      if (value) next.set(name, value);
      else next.delete(name);
      return next;
    }, { replace: true });
  }, [setParams]);
  useEffect(() => {
    if (debouncedSearch === search && debouncedSearch !== inAddress) setFilter('search', debouncedSearch);
  }, [debouncedSearch, search, inAddress, setFilter]);

  const department = params.get('department') ?? ALL;
  const status = EMPLOYEE_STATUSES.find((s) => s.value === params.get('status'))?.value as Employee['status'];
  const rowsShown = ROWS.find((r) => r.value === params.get('rows'))?.value ?? 'active';
  const filters = { search: debouncedSearch, departmentId: department === ALL ? undefined : department, status, state: rowsShown };
  const filtered = Boolean(debouncedSearch || status || department !== ALL || rowsShown !== 'active');

  const list = useEmployees(filters);
  const departments = useEmployeeDepartments();
  const summary = useEmployeeSummary();
  const logins = useStaffLoginsOf(list.data.map((e) => e.id), canInvite);
  /** Chosen rows by id, with the name for the window that asks. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, string>>(new Map());
  const [inviting, setInviting] = useState<PersonToInvite[] | null>(null);
  const [exporting, setExporting] = useState(false);

  function choose(employee: Employee, on: boolean) {
    setChosen((current) => {
      const next = new Map(current);
      if (on) next.set(employee.id, employee.name);
      else next.delete(employee.id);
      return next;
    });
  }

  /** Everybody the search and filters find, not only the rows loaded so far. The server keeps first that somebody takes them. */
  async function exportList() {
    if (!checkExportAllowed()) return;
    setExporting(true);
    try {
      const everybody = await fetchAllEmployees(filters);
      await tellExported(everybody.length, filters);
      downloadCsv('employees.csv', toCsv(everybody, [
        { header: 'Employee number', value: (e) => e.employeeCode },
        { header: 'Name', value: (e) => e.name },
        { header: 'Department', value: (e) => e.department?.name },
        { header: 'Designation', value: (e) => e.designation },
        { header: 'Joining date', value: (e) => e.joiningDate?.slice(0, 10) },
        { header: 'Status', value: (e) => EMPLOYEE_STATUSES.find((s) => s.value === (e.status ?? 'ACTIVE'))?.label },
        { header: 'Archived', value: (e) => (e.isActive ? 'No' : 'Yes') },
      ]));
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Could not export the list') });
    } finally {
      setExporting(false);
    }
  }

  const open = (employee: Employee) => navigate(`/hr/employees/${employee.id}`);
  function menu(employee: Employee): MenuItem[] {
    const state = logins.data.get(employee.id)?.state;
    const isForOwner = employee.payHidden && !isOwnerUser(user);
    const mayInvite = canInvite && !isForOwner && employee.isActive && employee.status !== 'EXITED' && (state === 'NOT_INVITED' || state === 'INVITED' || state === 'EXPIRED');
    return [
      { label: 'Open', icon: 'eye', onSelect: () => open(employee) },
      ...(canEdit ? [{ label: 'Edit', icon: 'edit' as const, onSelect: () => navigate(`/hr/employees/${employee.id}/edit`, { state: FROM_HR }) }] : []),
      ...(mayInvite ? [{ label: state === 'NOT_INVITED' ? 'Invite to the app' : 'Invite again', icon: 'smartphone' as const, onSelect: () => setInviting([employee]) }] : []),
    ];
  }

  const columns: Column<Employee>[] = [
    ...(canInvite ? [{
      key: 'choose', header: <span className="sr-only">Choose</span>, width: 24,
      cell: (row: Employee) => {
        const on = chosen.has(row.id);
        // Nobody who has left or is archived can be invited.
        return on || (row.isActive && row.status !== 'EXITED') ? <Checkbox label={`Choose ${row.name}`} checked={on} onChange={(next) => choose(row, next)} /> : null;
      },
    }] : []),
    { key: 'name', header: 'Employee', cell: (row) => <PersonCell name={row.name} sub={row.employeeCode} to={`/hr/employees/${row.id}`} /> },
    { key: 'department', header: 'Department', width: 90, cell: (row) => <span className="text-hr-muted">{row.department?.name ?? 'None'}</span> },
    { key: 'designation', header: 'Designation', width: 120, cell: (row) => row.designation ?? 'None' },
    { key: 'joined', header: 'Joined', width: 90, cell: (row) => <span className="text-hr-muted">{row.joiningDate ? formatDate(row.joiningDate) : 'Not set'}</span> },
    { key: 'status', header: 'Status', width: 100, cell: (row) => <span className="flex flex-wrap gap-1"><Badge status={EMPLOYEE_STATUS[row.status ?? 'ACTIVE']} />{!row.isActive && <Badge status="archived" />}{row.payHidden && <Badge status="pay-hidden" />}</span> },
    ...(canInvite ? [{ key: 'access', header: 'App access', width: 140, cell: (row: Employee) => { const login = logins.data.get(row.id); return login ? <span className="flex flex-wrap gap-1"><Badge status={APP_ACCESS[login.state]} />{login.phoneWaiting && <Badge status="new-phone" />}</span> : null; } }] : []),
    { key: 'actions', header: <span className="sr-only">Actions</span>, width: 44, cell: (row) => <RowMenu name={row.name} items={menu(row)} /> },
  ];

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees' }]}
        title="Employees"
        subtitle="Your staff and their details. App logins and pay all hang on these records."
        actions={canChange && (
          <>
            {canInvite && (
              <Button
                look="secondary"
                icon="smartphone"
                disabled={!chosen.size || chosen.size > INVITE_LIMIT}
                title={chosen.size > INVITE_LIMIT ? `Choose up to ${INVITE_LIMIT} people at a time` : chosen.size ? undefined : 'Choose people in the list first'}
                onClick={() => setInviting([...chosen].map(([id, name]) => ({ id, name })))}
              >
                {chosen.size ? `Invite ${chosen.size} to the app` : 'Invite to the app'}
              </Button>
            )}
            {canImport && <ButtonLink look="secondary" icon="file" to="/hr/employees/import">Import</ButtonLink>}
            {canEdit && <ButtonLink icon="plus" to="/hr/employees/new" state={FROM_HR}>Add employee</ButtonLink>}
          </>
        )}
      />
      {summary.isError ? <LoadProblem what="head count" error={summary.error} onRetry={() => void summary.refetch()} /> : !filtered && (
        <div className="flex flex-wrap gap-4">
          <Tile title="Working here" value={summary.data?.working ?? '…'} caption={people(summary.data?.working)} icon="people" />
          <Tile title="On notice" value={summary.data?.onNotice ?? '…'} caption={people(summary.data?.onNotice)} icon="logout" to="/hr/employees?status=ON_NOTICE" />
        </div>
      )}
      <div className="flex flex-wrap items-center gap-3">
        <TextField type="search" label="Search employees" hideLabel leading="search" placeholder="Search name, number, email or phone" value={search} onChange={setSearch} className="w-full sm:w-[390px]" />
        <SelectField label="Department" hideLabel value={department} onChange={(v) => setFilter('department', v === ALL ? '' : v)} options={[{ value: ALL, label: 'All departments' }, ...(departments.data ?? []).map((d) => ({ value: d.id, label: d.name }))]} className="w-[190px]" />
        <SelectField label="Status" hideLabel value={status ?? ALL} onChange={(v) => setFilter('status', v === ALL ? '' : v)} options={[{ value: ALL, label: 'Any status' }, ...EMPLOYEE_STATUSES]} className="w-[160px]" />
        <SelectField label="Rows" hideLabel value={rowsShown} onChange={(v) => setFilter('rows', v === 'active' ? '' : v)} options={ROWS} className="w-[170px]" />
        {chosen.size > 0 && <Button look="tertiary" size="small" onClick={() => setChosen(new Map())}>Clear choice ({chosen.size})</Button>}
        <Button look="secondary" size="small" icon="download" className="sm:ml-auto" busy={exporting && 'Exporting'} onClick={() => void exportList()}>Export</Button>
      </div>
      {departments.isError && <LoadProblem what="list of departments" error={departments.error} onRetry={() => void departments.refetch()} />}
      {logins.error ? <LoadProblem what="app access" error={logins.error} onRetry={logins.refetch} /> : null}
      <Loaded query={{ ...list, data: list.isLoading || list.isError ? undefined : list.data }}>
        {(rows) => (rows.length > 0 ? (
          <DataTable caption="Employees" columns={columns} rows={rows} rowKey={(row) => row.id} onOpen={open}>
            {list.isFetchNextPageError ? <LoadProblem what="next page of employees" error={list.error} onRetry={() => void list.fetchNextPage()} /> : (
              <div className="flex items-center gap-3">
                <span className="hr-foot text-hr-muted">{rows.length} {people(rows.length)}{list.hasNextPage ? ' loaded' : ''}</span>
                {list.hasNextPage && <Button look="secondary" size="small" busy={list.isFetchingNextPage && 'Loading'} onClick={() => void list.fetchNextPage()}>Load more</Button>}
              </div>
            )}
          </DataTable>
        ) : filtered ? (
          <EmptyState icon="people" title="No employee matches the search" body="Check the spelling, or clear the search and filters." action={<Button look="secondary" size="small" onClick={() => { setSearch(''); setParams({}, { replace: true }); }}>Clear the search and filters</Button>} />
        ) : (
          <EmptyState icon="people" title="No employees yet" body="Add your first employee to start the staff record." />
        ))}
      </Loaded>
      {inviting && (
        <InviteDialog
          people={inviting}
          onClose={(invited) => { setInviting(null); if (invited) setChosen(new Map()); }}
        />
      )}
    </>
  );
}

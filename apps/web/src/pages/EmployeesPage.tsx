import { useCallback, useEffect, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { IdCard, Pencil, Plus, Eye, Smartphone } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, SearchInput, CreatePageLayout, EmptyState, QueryErrorLine, QueryState } from '@/components/shared';
import { useDebouncedValue } from '@/hooks/use-debounced-value';
import { cn } from '@/lib/cn';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Badge } from '@/components/ui/badge';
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
  useEmployees,
  useEmployeeDepartments,
  useEmployeeSummary,
  type Employee,
} from '@/hooks/use-employees';
import { useStaffLoginsAvailable, useStaffLoginsOf } from '@/hooks/use-staff-logins';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './accounting/format-date';
import { EditEmployee, EmployeeEditor } from './employees/EmployeeEditor';
import { EMPLOYEE_STATUS_LABEL, employeeStatusVariant } from './employees/employee-status';
import { AppAccessBadge } from './hr/app-access';
import { INVITE_LIMIT, InviteManyDialog } from './hr/InviteManyDialog';

type StatusFilter = 'all' | 'active' | 'inactive';
const STATUSES: NonNullable<Employee['status']>[] = ['ACTIVE', 'ON_NOTICE', 'EXITED'];

function initialsOf(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length >= 2) return `${parts[0][0]}${parts[1][0]}`.toUpperCase();
  return name.slice(0, 2).toUpperCase() || '??';
}

export function EmployeesPage({ createOnly = false }: { createOnly?: boolean }) {
  return createOnly ? <EmployeesCreateView /> : <EmployeesListView />;
}

function EmployeesCreateView() {
  const navigate = useNavigate();
  return (
    <AppLayout>
      <CreatePageLayout title="Add employee" description="Add a person to your staff" backTo="/hr/employees">
        <Card>
          <CardHeader>
            <CardTitle>Employee details</CardTitle>
          </CardHeader>
          <CardContent>
            <EmployeeEditor onDone={() => navigate('/hr/employees')} />
          </CardContent>
        </Card>
      </CreatePageLayout>
    </AppLayout>
  );
}

function EmployeesListView() {
  const user = useAuthStore((s) => s.user);
  const canChange = hasPermission(user, 'employee:write');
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
  const departmentFilter = params.get('department') ?? 'all';
  const statusFilter = STATUSES.find((status) => status === params.get('status')) ?? 'all';
  const stateFilter: StatusFilter = params.get('rows') === 'all' || params.get('rows') === 'inactive' ? (params.get('rows') as StatusFilter) : 'active';

  const list = useEmployees({
    search: debouncedSearch,
    departmentId: departmentFilter === 'all' ? undefined : departmentFilter,
    status: statusFilter === 'all' ? undefined : statusFilter,
    state: stateFilter,
  });
  const { data: employees, fetchNextPage, hasNextPage, isFetchingNextPage } = list;
  const departmentList = useEmployeeDepartments();
  const departments = departmentList.data ?? [];
  const summary = useEmployeeSummary();
  const logins = useStaffLoginsOf(employees.map((e) => e.id), canInvite);
  /** Chosen rows by id, with the name for the window that asks. */
  const [chosen, setChosen] = useState<ReadonlyMap<string, string>>(new Map());
  const [inviting, setInviting] = useState(false);

  const [adding, setAdding] = useState(false);
  /** Only who is being edited. The form loads the record itself: the list row is not the whole of it. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);

  function closeForm() {
    setAdding(false);
    setEditingId(null);
  }

  function choose(employee: Employee, on: boolean) {
    setChosen((current) => {
      const next = new Map(current);
      if (on) next.set(employee.id, employee.name);
      else next.delete(employee.id);
      return next;
    });
  }

  return (
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 max-md:p-0 sm:p-6">
        <PageHeader
          title="Employees"
          description="Your staff and their details. Logins, leave and pay all hang on these records."
        >
          <SearchInput
            className="w-full sm:w-72"
            placeholder="Search name, number, email or phone"
            value={search}
            onChange={setSearch}
            ariaLabel="Search employees"
          />
          {canInvite ? (
            <Button variant="outline" onClick={() => setInviting(true)} disabled={!chosen.size || chosen.size > INVITE_LIMIT} title={chosen.size > INVITE_LIMIT ? `Choose up to ${INVITE_LIMIT} people at a time` : chosen.size ? undefined : 'Choose people in the list first'}>
              <Smartphone className="h-4 w-4" aria-hidden="true" />
              {chosen.size ? `Invite ${chosen.size} to the app` : 'Invite to the app'}
            </Button>
          ) : null}
          {canChange ? (
            <Button onClick={() => setAdding(true)}>
              <Plus className="h-4 w-4" aria-hidden="true" />
              Add employee
            </Button>
          ) : null}
        </PageHeader>

        {summary.isError ? (
          <QueryErrorLine error={summary.error} what="head counts" onRetry={() => void summary.refetch()} />
        ) : (
          <div className="m-strip grid gap-3 sm:grid-cols-2">
            <Count label="Working here" value={summary.data?.working} />
            <Count label="On notice" value={summary.data?.onNotice} />
          </div>
        )}

        <div className="m-filters flex flex-wrap items-center gap-2">
          <Select value={departmentFilter} onValueChange={(v) => setFilter('department', v === 'all' ? '' : v)}>
            <SelectTrigger className="m-wide w-52" aria-label="Department"><SelectValue placeholder="All departments" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(v) => setFilter('status', v === 'all' ? '' : v)}>
            <SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="ON_NOTICE">On notice</SelectItem>
              <SelectItem value="EXITED">Exited</SelectItem>
            </SelectContent>
          </Select>
          <Select value={stateFilter} onValueChange={(v) => setFilter('rows', v === 'active' ? '' : v)}>
            <SelectTrigger className="w-40" aria-label="Active or archived rows"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active rows</SelectItem>
              <SelectItem value="inactive">Archived rows</SelectItem>
              <SelectItem value="all">All rows</SelectItem>
            </SelectContent>
          </Select>
          {chosen.size ? <Button variant="ghost" size="sm" onClick={() => setChosen(new Map())}>Clear choice ({chosen.size})</Button> : null}
        </div>

        {departmentList.isError ? (
          <QueryErrorLine error={departmentList.error} what="departments" onRetry={() => void departmentList.refetch()} />
        ) : null}

        <QueryState
          query={list}
          what="employees"
          empty={(
            <EmptyState
              icon={IdCard}
              title={debouncedSearch ? 'No employee matches the search' : 'No employees yet'}
              description={debouncedSearch ? 'Try a different name, number or phone.' : 'Add your first employee to start the staff record.'}
              action={!debouncedSearch && canChange ? (
                <Button onClick={() => setAdding(true)}>
                  <Plus className="h-4 w-4" aria-hidden="true" />
                  Add employee
                </Button>
              ) : undefined}
            />
          )}
        >
          {(rows) => (
            <Card>
              <CardContent className="px-0">
                <Table>
                  <TableHeader>
                    <TableRow>
                      {canInvite ? <TableHead className="w-10"><span className="sr-only">Choose</span></TableHead> : null}
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead>Designation</TableHead>
                      <TableHead>Joined</TableHead>
                      <TableHead>Status</TableHead>
                      {canInvite ? <TableHead>App access</TableHead> : null}
                      <TableHead className="text-right">Actions</TableHead>
                    </TableRow>
                  </TableHeader>
                  <TableBody>
                    {rows.map((e) => (
                      <TableRow
                        key={e.id}
                        data-testid={`employee-${e.employeeCode}`}
                        className={cn(!e.isActive && 'opacity-60')}
                      >
                        {canInvite ? (
                          <TableCell>
                            <input type="checkbox" className="h-4 w-4" aria-label={`Choose ${e.name}`} checked={chosen.has(e.id)} disabled={!chosen.has(e.id) && (!e.isActive || e.status === 'EXITED')} onChange={(event) => choose(e, event.target.checked)} />
                          </TableCell>
                        ) : null}
                        <TableCell>
                          <Link className="flex items-center gap-2 text-left" to={`/hr/employees/${e.id}`}>
                            <span className="flex h-8 w-8 items-center justify-center rounded-full bg-muted text-xs font-medium">
                              {initialsOf(e.name)}
                            </span>
                            <span>
                              <span className="block text-sm font-medium">{e.name}</span>
                              <span className="block text-xs text-muted-foreground">{e.employeeCode}</span>
                            </span>
                          </Link>
                        </TableCell>
                        <TableCell className="text-sm">{e.department?.name ?? '—'}</TableCell>
                        <TableCell className="text-sm">{e.designation ?? '—'}</TableCell>
                        <TableCell className="whitespace-nowrap text-sm">{e.joiningDate ? formatDate(e.joiningDate) : '—'}</TableCell>
                        <TableCell>
                          <Badge variant={employeeStatusVariant(e.status ?? 'ACTIVE')} className="whitespace-nowrap">{EMPLOYEE_STATUS_LABEL[e.status ?? 'ACTIVE']}</Badge>
                          {!e.isActive && <Badge variant="outline" className="ml-1">Archived</Badge>}
                        </TableCell>
                        {canInvite ? <TableCell>{logins.data.has(e.id) ? <AppAccessBadge state={logins.data.get(e.id)!.state} /> : null}</TableCell> : null}
                        <TableCell className="whitespace-nowrap text-right">
                          <Button asChild variant="ghost" size="icon">
                            <Link to={`/hr/employees/${e.id}`} aria-label={`View ${e.name}`}><Eye className="h-4 w-4" /></Link>
                          </Button>
                          {canChange ? (
                            <Button variant="ghost" size="icon" aria-label={`Edit ${e.name}`} onClick={() => setEditingId(e.id)}>
                              <Pencil className="h-4 w-4" />
                            </Button>
                          ) : null}
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
                {logins.error ? <QueryErrorLine error={logins.error} what="app access" onRetry={logins.refetch} /> : null}
                {list.isFetchNextPageError ? (
                  <QueryErrorLine error={list.error} what="next employees" onRetry={() => void fetchNextPage()} />
                ) : null}
                {hasNextPage && !list.isFetchNextPageError && (
                  <div className="flex justify-center py-3">
                    <Button variant="outline" size="sm" onClick={() => void fetchNextPage()} loading={isFetchingNextPage} loadingLabel="Loading…">
                      Load more
                    </Button>
                  </div>
                )}
              </CardContent>
            </Card>
          )}
        </QueryState>

        <Sheet open={adding || !!editingId} onOpenChange={(open) => { if (!open && !saving) closeForm(); }}>
          <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
            <SheetHeader>
              <SheetTitle>{editingId ? 'Edit employee' : 'Add employee'}</SheetTitle>
              <SheetDescription>
                {editingId ? 'Change the details of this employee.' : 'Add a person to your staff. The employee number is automatic unless you type one.'}
              </SheetDescription>
            </SheetHeader>
            <div className="px-4 pb-6 max-md:px-0 max-md:pt-4">
              {editingId ? (
                <EditEmployee key={editingId} id={editingId} onDone={closeForm} onCancel={closeForm} onSavingChange={setSaving} />
              ) : adding ? (
                <EmployeeEditor onDone={closeForm} onCancel={closeForm} onSavingChange={setSaving} />
              ) : null}
            </div>
          </SheetContent>
        </Sheet>

        {inviting ? (
          <InviteManyDialog
            chosen={[...chosen].map(([id, name]) => ({ id, name }))}
            onClose={(invited) => { setInviting(false); if (invited) setChosen(new Map()); }}
          />
        ) : null}
      </div>
    </AppLayout>
  );
}

function Count({ label, value }: { label: string; value: number | undefined }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-sm font-medium text-muted-foreground">{label}</CardTitle></CardHeader>
      <CardContent><span className="text-2xl font-semibold tabular-nums">{value ?? '–'}</span></CardContent>
    </Card>
  );
}

export default EmployeesPage;

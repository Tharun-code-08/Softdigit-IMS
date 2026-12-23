import { useEffect, useMemo, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { toast } from 'sonner';
import { Calculator, IdCard, Pencil, Plus, Eye } from '@/components/ui/icons';
import { AppLayout } from '@/components/AppLayout';
import { PageHeader, SearchInput, ConfirmDialog, CreatePageLayout, EmptyState, QueryErrorLine, QueryState } from '@/components/shared';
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
  useEmployee,
  useUpdateEmployee,
  useEmployeeDepartments,
  type Employee,
} from '@/hooks/use-employees';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { formatDate } from './accounting/format-date';
import { AccountNumber } from './employees/AccountNumber';
import { EditEmployee, EmployeeEditor, EMPLOYMENT_TYPES, PAY_TYPES } from './employees/EmployeeEditor';

type StatusFilter = 'all' | 'active' | 'inactive';

const STATUS_LABEL: Record<string, string> = {
  ACTIVE: 'Active',
  ON_NOTICE: 'On notice',
  EXITED: 'Exited',
};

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

export function EmployeesPage({ createOnly = false }: { createOnly?: boolean }) {
  return createOnly ? <EmployeesCreateView /> : <EmployeesListView />;
}

function EmployeesCreateView() {
  const navigate = useNavigate();
  return (
    <AppLayout>
      <CreatePageLayout title="Add employee" description="Add a person to your staff" backTo="/employees">
        <Card>
          <CardHeader>
            <CardTitle>Employee details</CardTitle>
          </CardHeader>
          <CardContent>
            <EmployeeEditor onDone={() => navigate('/employees')} />
          </CardContent>
        </Card>
      </CreatePageLayout>
    </AppLayout>
  );
}

function EmployeesListView() {
  const user = useAuthStore((s) => s.user);
  const canSeePay = hasPermission(user, 'payroll:read');
  const canSeeBank = hasPermission(user, 'employee:private');
  const [recordParams, setRecordParams] = useSearchParams();
  const [search, setSearch] = useState(() => recordParams.get('search') ?? '');
  useEffect(() => { setSearch(recordParams.get('search') ?? ''); }, [recordParams]);
  const debouncedSearch = useDebouncedValue(search, 300);
  const [departmentFilter, setDepartmentFilter] = useState('all');
  const [statusFilter, setStatusFilter] = useState<Employee['status'] | 'all'>('all');
  const [stateFilter, setStateFilter] = useState<StatusFilter>('active');

  const list = useEmployees({
    search: debouncedSearch,
    departmentId: departmentFilter === 'all' ? undefined : departmentFilter,
    status: statusFilter === 'all' ? undefined : statusFilter,
    state: stateFilter,
  });
  const { data: employees, fetchNextPage, hasNextPage, isFetchingNextPage } = list;
  const departmentList = useEmployeeDepartments();
  const departments = departmentList.data ?? [];
  const updateEmployee = useUpdateEmployee();

  const [adding, setAdding] = useState(false);
  /** Only who is being edited. The form loads the record itself: the list row is not the whole of it. */
  const [editingId, setEditingId] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [viewing, setViewing] = useState<Employee | null>(null);
  const [deactivateTarget, setDeactivateTarget] = useState<Employee | null>(null);
  /** Set when a person cannot be restored because their last working day is in the past. */
  const [clearLastDayOf, setClearLastDayOf] = useState<Employee | null>(null);

  const linkedEmployee = useEmployee(recordParams.get('record') ?? '', !!recordParams.get('record'));
  useEffect(() => {
    // Only when the record the URL names is not the one shown already (the data object is new each query).
    if (linkedEmployee.data?.id && linkedEmployee.data.id !== viewing?.id) setViewing(linkedEmployee.data);
  }, [linkedEmployee.data, viewing?.id]);
  useEffect(() => { if (linkedEmployee.isError) toast.error('This employee record is unavailable or you do not have access.'); }, [linkedEmployee.isError]);

  const detail = useEmployee(viewing?.id ?? '', !!viewing && !editingId);
  const shown: Employee | null = detail.data ?? viewing ?? null;

  const stats = useMemo(() => {
    const active = employees.filter((e) => e.isActive && e.status !== 'EXITED').length;
    const onNotice = employees.filter((e) => e.status === 'ON_NOTICE').length;
    return { total: employees.length, active, onNotice };
  }, [employees]);

  function openView(e: Employee) {
    setViewing(e);
    setRecordParams({ record: e.id }, { replace: true });
  }

  function closeView() {
    setViewing(null);
    if (recordParams.get('record')) setRecordParams({}, { replace: true });
  }

  function closeForm() {
    setAdding(false);
    setEditingId(null);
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

  async function onRestore(employee: Employee, clearLastDay = false) {
    try {
      await updateEmployee.mutateAsync({ id: employee.id, payload: { isActive: true, ...(clearLastDay ? { exitDate: null } : {}) } });
      showActionSuccess({ message: 'Employee restored' });
      setClearLastDayOf(null);
    } catch (err: unknown) {
      if (!clearLastDay && getApiErrorCode(err) === 'LAST_DAY_IN_PAST') {
        setClearLastDayOf(employee);
        return;
      }
      showActionError({ message: getApiErrorMessage(err, 'Failed to restore employee') });
    }
  }

  return (
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 max-md:p-0 sm:p-6">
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
          <Button onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" aria-hidden="true" />
            Add employee
          </Button>
        </PageHeader>

        <div className="m-strip grid gap-3 sm:grid-cols-3">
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

        <div className="m-filters flex flex-wrap items-center gap-2">
          <Select value={departmentFilter} onValueChange={setDepartmentFilter}>
            <SelectTrigger className="m-wide w-52" aria-label="Department"><SelectValue placeholder="All departments" /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">All departments</SelectItem>
              {departments.map((d) => (
                <SelectItem key={d.id} value={d.id}>{d.name}</SelectItem>
              ))}
            </SelectContent>
          </Select>
          <Select value={statusFilter} onValueChange={(v) => setStatusFilter(v as Employee['status'] | 'all')}>
            <SelectTrigger className="w-40" aria-label="Status"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="all">Any status</SelectItem>
              <SelectItem value="ACTIVE">Active</SelectItem>
              <SelectItem value="ON_NOTICE">On notice</SelectItem>
              <SelectItem value="EXITED">Exited</SelectItem>
            </SelectContent>
          </Select>
          <Select value={stateFilter} onValueChange={(v) => setStateFilter(v as StatusFilter)}>
            <SelectTrigger className="w-40" aria-label="Active or archived rows"><SelectValue /></SelectTrigger>
            <SelectContent>
              <SelectItem value="active">Active rows</SelectItem>
              <SelectItem value="inactive">Archived rows</SelectItem>
              <SelectItem value="all">All rows</SelectItem>
            </SelectContent>
          </Select>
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
              action={!debouncedSearch ? (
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
                      <TableHead>Employee</TableHead>
                      <TableHead>Department</TableHead>
                      <TableHead className="hidden max-md:table-cell sm:table-cell">Designation</TableHead>
                      <TableHead className="hidden max-md:table-cell md:table-cell">Joined</TableHead>
                      <TableHead>Status</TableHead>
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
                        <TableCell className="hidden text-sm max-md:flex sm:table-cell">{e.designation ?? '—'}</TableCell>
                        <TableCell className="hidden text-sm max-md:flex md:table-cell">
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
                          <Button variant="ghost" size="icon" aria-label={`Edit ${e.name}`} onClick={() => setEditingId(e.id)}>
                            <Pencil className="h-4 w-4" />
                          </Button>
                        </TableCell>
                      </TableRow>
                    ))}
                  </TableBody>
                </Table>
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

        {shown && !editingId && (
          <Sheet open onOpenChange={(open) => { if (!open) closeView(); }}>
            <SheetContent className="w-full overflow-y-auto sm:max-w-xl">
              <SheetHeader>
                <SheetTitle>{shown.name}</SheetTitle>
                <SheetDescription>{shown.employeeCode} · {STATUS_LABEL[shown.status ?? 'ACTIVE']}</SheetDescription>
              </SheetHeader>
              <div className="space-y-4 px-4 pb-6 text-sm max-md:px-0 max-md:[&_p]:wrap-anywhere" data-testid="employee-detail">
                <div className="flex flex-wrap gap-2">
                  <Button variant="outline" size="sm" onClick={() => setEditingId(shown.id)}>
                    <Pencil className="h-4 w-4" aria-hidden="true" />
                    Edit
                  </Button>
                  {canSeePay ? (
                    <Button asChild variant="outline" size="sm">
                      <Link to={`/payroll?employee=${encodeURIComponent(shown.id)}`}>
                        <Calculator className="h-4 w-4" aria-hidden="true" />
                        Pay
                      </Link>
                    </Button>
                  ) : null}
                  <Button variant="ghost" size="sm" onClick={closeView}>Close</Button>
                </div>
                {detail.isError ? (
                  <QueryErrorLine error={detail.error} what="rest of the details" onRetry={() => void detail.refetch()} />
                ) : null}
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
                  {canSeePay ? (
                    <>
                      <Detail label="Pay basis" value={PAY_TYPES.find((t) => t.value === shown.payType)?.label} />
                      <Detail label="Basic pay" value={shown.basicSalary ? String(shown.basicSalary) : undefined} />
                    </>
                  ) : null}
                  {canSeeBank ? (
                    <>
                      <AccountNumber key={shown.id} employeeId={shown.id} masked={shown.bankAccountNumber} />
                      <Detail label="IFSC code" value={shown.bankIfsc} />
                      <Detail label="UPI id" value={shown.upiId} />
                    </>
                  ) : null}
                  <Detail label="Linked login" value={shown.user ? `${shown.user.name} (${shown.user.email})` : 'None'} />
                </div>
                {shown.notes && (
                  <div>
                    <p className="text-xs font-medium text-muted-foreground">Notes</p>
                    <p className="mt-1 whitespace-pre-wrap">{shown.notes}</p>
                  </div>
                )}
                {shown.isActive ? (
                  <Button variant="outline" size="sm" onClick={() => setDeactivateTarget(shown)}>
                    Archive this record
                  </Button>
                ) : (
                  <Button variant="outline" size="sm" onClick={() => void onRestore(shown)} loading={updateEmployee.isPending} loadingLabel="Restoring…">
                    Restore this record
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
          description="The record moves to the archived rows and keeps its employee number. If this person is leaving, set the last working day first, so payroll can pay the last month."
          loading={updateEmployee.isPending}
          confirmLabel="Archive"
          variant="destructive"
          onConfirm={() => void onDeactivate()}
        />

        <ConfirmDialog
          open={!!clearLastDayOf}
          onOpenChange={(open) => { if (!open) setClearLastDayOf(null); }}
          title={`Clear the last working day of ${clearLastDayOf?.name}?`}
          description={`The last working day${clearLastDayOf?.exitDate ? ` (${formatDate(clearLastDayOf.exitDate)})` : ''} is in the past, so this person would get no pay. If they work here again, clear it and restore the record.`}
          loading={updateEmployee.isPending}
          confirmLabel="Clear it and restore"
          onConfirm={() => { if (clearLastDayOf) void onRestore(clearLastDayOf, true); }}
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

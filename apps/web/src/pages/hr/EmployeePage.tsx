import { useState } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { AppLayout } from '@/components/AppLayout';
import { ConfirmDialog, PageHeader, QueryState } from '@/components/shared';
import { Badge } from '@/components/ui/badge';
import { Button } from '@/components/ui/button';
import { Card, CardContent, CardHeader, CardTitle } from '@/components/ui/card';
import { Calculator, Pencil } from '@/components/ui/icons';
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { useEmployee, useUpdateEmployee, type Employee } from '@/hooks/use-employees';
import { useStaffLogin, useStaffLoginsAvailable } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { formatDate } from '@/pages/accounting/format-date';
import { AccountNumber } from '@/pages/employees/AccountNumber';
import { EditEmployee, EMPLOYMENT_TYPES, PAY_TYPES } from '@/pages/employees/EmployeeEditor';
import { EMPLOYEE_STATUS_LABEL, employeeStatusVariant } from '@/pages/employees/employee-status';
import { useAuthStore } from '@/store/authStore';
import { HistoryLines } from './HistoryLines';
import { LoginPanel } from './LoginPanel';

/** One employee: details, bank, the phone app login and what was changed. Each tab has its own address. */
export function EmployeePage() {
  const { id = '' } = useParams();
  const employee = useEmployee(id);
  return (
    <AppLayout>
      <div className="workspace-page space-y-4 p-4 max-md:p-0 sm:p-6">
        <QueryState query={employee} what="employee" rows={6} cols={2}>
          {(data) => <EmployeeDetails key={data.id} employee={data} />}
        </QueryState>
      </div>
    </AppLayout>
  );
}

const day = (value?: string | null) => (value ? formatDate(value) : undefined);

function EmployeeDetails({ employee }: { employee: Employee }) {
  const user = useAuthStore((s) => s.user);
  const canChange = hasPermission(user, 'employee:write');
  const canSeePay = hasPermission(user, 'payroll:read');
  const canSeeBank = hasPermission(user, 'employee:private');
  const canInvite = useStaffLoginsAvailable(canChange) === true;
  const login = useStaffLogin(employee.id, canChange);
  // While inviting is switched off, the tab still shows for a login that is open, so HR can block it, and when it is not
  // known whether one is open.
  const showLogin = canChange && (canInvite || login.isError || (login.data !== undefined && !['NOT_INVITED', 'OTHER_LOGIN'].includes(login.data.state)));

  const tabs = [
    { value: 'overview', label: 'Overview', show: true },
    { value: 'bank', label: canSeeBank ? 'Bank and pay' : 'Pay', show: canSeeBank || canSeePay },
    { value: 'login', label: 'Login and phones', show: showLogin },
    { value: 'history', label: 'History', show: canChange },
  ].filter((tab) => tab.show);
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.value === params.get('tab'))?.value ?? 'overview';

  const [editing, setEditing] = useState(false);
  const [saving, setSaving] = useState(false);
  const status = employee.status ?? 'ACTIVE';

  return (
    <>
      <PageHeader
        title={employee.name}
        description={[employee.employeeCode, employee.designation].filter(Boolean).join(' · ')}
        breadcrumbs={[{ label: 'HR', href: '/hr/employees' }, { label: 'Employees', href: '/hr/employees' }, { label: employee.name }]}
      >
        <Badge variant={employeeStatusVariant(status)}>{EMPLOYEE_STATUS_LABEL[status]}</Badge>
        {!employee.isActive ? <Badge variant="outline">Archived</Badge> : null}
        {canSeePay ? (
          <Button asChild variant="outline">
            <Link to={`/hr/payroll?employee=${encodeURIComponent(employee.id)}`}><Calculator className="h-4 w-4" aria-hidden="true" />Pay</Link>
          </Button>
        ) : null}
        {canChange ? <Button onClick={() => setEditing(true)}><Pencil className="h-4 w-4" aria-hidden="true" />Edit</Button> : null}
      </PageHeader>

      <Tabs value={tab} onValueChange={(next) => setParams(next === 'overview' ? {} : { tab: next }, { replace: true })}>
        <TabsList>{tabs.map((t) => <TabsTrigger key={t.value} value={t.value}>{t.label}</TabsTrigger>)}</TabsList>
        <TabsContent value="overview" className="space-y-4">
          <div className="grid gap-4 lg:grid-cols-2">
            <Details title="Personal details" rows={[
              ['Email', employee.email], ['Phone', employee.phone],
              // Only for the people who keep the records; others see how to reach a colleague.
              ...(canChange ? [['Date of birth', day(employee.dateOfBirth)], ['Gender', employee.gender], ['Address', employee.address]] satisfies Row[] : []),
              ['Emergency contact', employee.emergencyContact],
            ]} />
            <Details title="Job details" rows={[
              ['Department', employee.department?.name], ['Designation', employee.designation],
              ['Employment type', EMPLOYMENT_TYPES.find((t) => t.value === employee.employmentType)?.label], ['Work location', employee.shop?.shopName],
              ['Reports to', employee.reportsTo ? `${employee.reportsTo.name} (${employee.reportsTo.employeeCode})` : undefined],
              ['Joining date', day(employee.joiningDate)], ['Last working day', day(employee.exitDate)],
              ['Linked login', employee.user ? [employee.user.name, employee.user.email && `(${employee.user.email})`].filter(Boolean).join(' ') : 'None'],
            ]} />
          </div>
          {employee.notes ? (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Notes</CardTitle></CardHeader>
              <CardContent className="whitespace-pre-wrap text-sm wrap-anywhere">{employee.notes}</CardContent>
            </Card>
          ) : null}
          {canChange ? <ArchiveButton employee={employee} /> : null}
        </TabsContent>
        <TabsContent value="bank" className="grid gap-4 lg:grid-cols-2">
          {canSeeBank ? (
            <Card>
              <CardHeader className="pb-2"><CardTitle className="text-base">Bank</CardTitle></CardHeader>
              <CardContent className="space-y-3 text-sm">
                <AccountNumber key={employee.id} employeeId={employee.id} masked={employee.bankAccountNumber} />
                <Rows rows={[['Account holder', employee.bankAccountName], ['IFSC code', employee.bankIfsc], ['UPI id', employee.upiId]]} />
              </CardContent>
            </Card>
          ) : null}
          {canSeePay ? (
            <Details title="Pay" rows={[['Pay basis', PAY_TYPES.find((t) => t.value === employee.payType)?.label], ['Basic pay, for your records', employee.basicSalary ? String(employee.basicSalary) : undefined]]} />
          ) : null}
        </TabsContent>
        {showLogin ? <TabsContent value="login"><LoginPanel employeeId={employee.id} name={employee.name} canInvite={canInvite} /></TabsContent> : null}
        {canChange ? (
          <TabsContent value="history">
            <Card><CardContent className="px-0 py-1"><HistoryLines filters={{ employeeId: employee.id }} /></CardContent></Card>
          </TabsContent>
        ) : null}
      </Tabs>

      <Sheet open={editing} onOpenChange={(open) => { if (!open && !saving) setEditing(false); }}>
        <SheetContent className="w-full overflow-y-auto sm:max-w-2xl">
          <SheetHeader>
            <SheetTitle>Edit employee</SheetTitle>
            <SheetDescription>Change the details of this employee.</SheetDescription>
          </SheetHeader>
          <div className="px-4 pb-6 max-md:px-0 max-md:pt-4">
            {editing ? <EditEmployee id={employee.id} onDone={() => setEditing(false)} onCancel={() => setEditing(false)} onSavingChange={setSaving} /> : null}
          </div>
        </SheetContent>
      </Sheet>
    </>
  );
}

type Row = [label: string, value: string | null | undefined];

function Details({ title, rows }: { title: string; rows: Row[] }) {
  return (
    <Card>
      <CardHeader className="pb-2"><CardTitle className="text-base">{title}</CardTitle></CardHeader>
      <CardContent className="text-sm"><Rows rows={rows} /></CardContent>
    </Card>
  );
}

function Rows({ rows }: { rows: Row[] }) {
  return (
    <dl className="divide-y divide-border">
      {rows.map(([label, value]) => (
        <div key={label} className="flex justify-between gap-6 py-2">
          <dt className="shrink-0 text-muted-foreground">{label}</dt>
          <dd className="text-right font-medium wrap-anywhere">{value || '—'}</dd>
        </div>
      ))}
    </dl>
  );
}

/** Archives or restores the record. A last working day in the past must be cleared before a restore. */
function ArchiveButton({ employee }: { employee: Employee }) {
  const update = useUpdateEmployee();
  const [asking, setAsking] = useState<'archive' | 'clear-last-day' | null>(null);

  async function archive() {
    try {
      await update.mutateAsync({ id: employee.id, payload: { isActive: false } });
      showActionSuccess({ message: 'Employee archived' });
      setAsking(null);
    } catch (err: unknown) {
      showActionError({ message: getApiErrorMessage(err, 'Failed to archive employee') });
    }
  }

  async function restore(clearLastDay = false) {
    try {
      await update.mutateAsync({ id: employee.id, payload: { isActive: true, ...(clearLastDay ? { exitDate: null } : {}) } });
      showActionSuccess({ message: 'Employee restored' });
      setAsking(null);
    } catch (err: unknown) {
      if (!clearLastDay && getApiErrorCode(err) === 'LAST_DAY_IN_PAST') setAsking('clear-last-day');
      else showActionError({ message: getApiErrorMessage(err, 'Failed to restore employee') });
    }
  }

  return (
    <>
      {employee.isActive ? (
        <Button variant="outline" size="sm" onClick={() => setAsking('archive')}>Archive this record</Button>
      ) : (
        <Button variant="outline" size="sm" onClick={() => void restore()} loading={update.isPending} loadingLabel="Restoring…">Restore this record</Button>
      )}
      <ConfirmDialog
        open={asking === 'archive'}
        onOpenChange={(open) => { if (!open) setAsking(null); }}
        title={`Archive ${employee.name}?`}
        description="The record moves to the archived rows and keeps its employee number. If this person is leaving, set the last working day first, so payroll can pay the last month."
        loading={update.isPending}
        confirmLabel="Archive"
        variant="destructive"
        onConfirm={() => void archive()}
      />
      <ConfirmDialog
        open={asking === 'clear-last-day'}
        onOpenChange={(open) => { if (!open) setAsking(null); }}
        title={`Clear the last working day of ${employee.name}?`}
        description={`The last working day${employee.exitDate ? ` (${formatDate(employee.exitDate)})` : ''} is in the past, so this person would get no pay. If they work here again, clear it and restore the record.`}
        loading={update.isPending}
        confirmLabel="Clear it and restore"
        onConfirm={() => void restore(true)}
      />
    </>
  );
}

export default EmployeePage;

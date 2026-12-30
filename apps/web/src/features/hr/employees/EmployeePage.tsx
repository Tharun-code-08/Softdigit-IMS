import { useEffect, useRef, useState } from 'react';
import { useParams, useSearchParams } from 'react-router-dom';
import * as Tabs from '@radix-ui/react-tabs';
import { formatDate } from '@/pages/accounting/format-date';
import { useBankAccounts } from '@/hooks/use-bank-accounts';
import { useEmployeeDocuments } from '@/hooks/use-employee-documents';
import { useEmployeeJob, type EmployeeJob } from '@/hooks/use-employee-job';
import { useEmployee, useUpdateEmployee, type Employee } from '@/hooks/use-employees';
import { useHrSettings } from '@/hooks/use-hr-settings';
import { useHrSetupAvailable } from '@/hooks/use-hr-setup';
import { useHrNoticeAvailable } from '@/hooks/use-hr-notice';
import { useLeaveFrom } from '@/hooks/use-leave';
import { usePaySetup } from '@/hooks/use-pay-setup';
import { useStaffLogin, useStaffLoginsAvailable, useStaffPhones, type StaffLoginState } from '@/hooks/use-staff-logins';
import { showActionError, showActionSuccess } from '@/lib/action-feedback';
import { getApiErrorCode, getApiErrorMessage } from '@/lib/api-error';
import { hasPermission } from '@/lib/permissions';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';
import { BankCard } from '../accounts/BankCard';
import { useHasHrRole, useHrCan, useIsOwnRecord, useIsPayHiddenFromMe } from '../door/use-hr-can';
import { DocumentsTab } from '../documents/DocumentsTab';
import { HistoryLines } from '../history/HistoryLines';
import { archiveEffects } from '../job/job-text';
import { WhatHappens } from '../job/job-window';
import { JobHistoryTab } from '../job/JobHistoryTab';
import { TakeBackLastDayDialog } from '../job/LastDayDialogs';
import { CHANGE_WORDS } from '../payroll/change-words';
import { LeaveTab } from '../leave/LeaveTab';
import { companyToday, rupees } from '../payroll/payroll-format';
import { PayslipsTab } from '../payslips/PayslipsTab';
import { SalaryTab } from '../salary/SalaryTab';
import { Badge, Button, ButtonLink, Card, CardTitle, LoadProblem, Note, TextLink } from '../ui/basics';
import { Confirm } from '../ui/dialogs';
import { Loaded, PageHeader } from '../ui/page';
import { CheckInCard } from './CheckInCard';
import { Details, type Row } from './Details';
import { PRIVATE_FIELDS, wasShown } from './employee-form';
import { EMPLOYEE_STATUS, EMPLOYMENT_TYPES, PAY_TYPES, RELATIVES } from './employee-status';
import { FaceCard } from './FaceCard';
import { FROM_HR, ownRecordNote } from './form-link';
import { IdNumbersCard } from './IdNumbersCard';
import { LoginPanel } from './LoginPanel';
import { NoticeCard } from './NoticeCard';
import { PayHiddenCard } from './PayHiddenCard';

/** One employee: details, job history, salary, bank, the phone app login and what was changed. Each tab has its own address. */
export function EmployeePage() {
  const { id = '' } = useParams();
  const employee = useEmployee(id);
  return <Loaded query={employee}>{(data) => <EmployeeDetails key={data.id} employee={data} />}</Loaded>;
}

const day = (value?: string | null) => (value ? formatDate(value) : undefined);

const TAB = 'hr-sub flex outline-offset-[-3px] h-11 min-w-fit max-w-[190px] flex-1 items-center px-2 justify-center whitespace-nowrap border-b border-hr-line text-hr-muted hover:text-hr-ink data-[state=active]:border-b-2 data-[state=active]:border-hr-accent data-[state=active]:font-semibold data-[state=active]:text-hr-ink';

function EmployeeDetails({ employee }: { employee: Employee }) {
  const user = useAuthStore((s) => s.user);
  const canChange = hasPermission(user, 'employee:write');
  const canEdit = useHrCan().changePeople && canChange;
  const canSeeFace = canEdit && hasPermission(user, 'attendance:private');
  const isOwn = useIsOwnRecord(employee);
  const settings = useHrSettings(isOwn);
  const isPayHidden = useIsPayHiddenFromMe(employee);
  const canSeePay = hasPermission(user, 'payroll:read') && !isPayHidden;
  // A field the server left out is not an empty one: the card would say “None”.
  const canSeeBank = hasPermission(user, 'employee:private') && !isPayHidden && wasShown(employee, PRIVATE_FIELDS);
  // In a company with the new payroll the pay has a tab of its own.
  const hasSalaryTab = !!usePaySetup('', canSeePay).data && canSeePay;
  const accounts = useBankAccounts(employee.id, canSeePay && canSeeBank);
  const bankWaits = canSeeBank && !!accounts.data?.changes?.some(({ refused }) => !refused);
  const hasHrRole = useHasHrRole();
  // What is hidden can be shown again also after the HR role was switched off.
  const canHidePay = isOwnerUser(user) && (hasHrRole || employee.payHidden === true);
  const canInvite = useStaffLoginsAvailable(canChange) === true;
  const login = useStaffLogin(employee.id, canChange);
  // A paid login is managed elsewhere, but the phones it is used on only here.
  const paidLoginPhones = useStaffPhones(employee.id, canChange && login.data?.state === 'OTHER_LOGIN');
  // While inviting is switched off, the tab still shows for a login that is open, so HR can block it or sign out a phone,
  // and when it is not known whether there is one.
  const showLogin = canChange && (canInvite || login.isError || paidLoginPhones.isError || !!paidLoginPhones.data?.length || (login.data !== undefined && !['NOT_INVITED', 'OTHER_LOGIN'].includes(login.data.state)));
  const attendance = useHrSetupAvailable(hasPermission(user, 'employee:read'));
  const hasNotice = useHrNoticeAvailable(canChange).data === true;
  const hasLeave = useLeaveFrom(canEdit) !== null && canEdit;
  // Also while it is asked again, or the tab would go away under the button.
  const attendanceFailed = attendance.data === undefined && attendance.errorUpdateCount > 0;
  const job = useEmployeeJob(employee.id, canChange);
  const jobFailed = job.data === undefined && job.errorUpdateCount > 0;
  const documents = useEmployeeDocuments(employee.id, canSeeBank);
  const documentsFailed = documents.data === undefined && documents.errorUpdateCount > 0;
  // Both say whether the company has the newer parts of HR.
  const hasNewerParts = !!(documents.data ?? job.data);
  const hasLeft = employee.status === 'EXITED' || !employee.isActive || (!!employee.exitDate && employee.exitDate.slice(0, 10) < companyToday());
  const relative = RELATIVES.find(({ value }) => value === employee.fatherOrHusband)?.label;

  const tabs = [
    { value: 'overview', label: 'Overview', show: true },
    { value: 'job', label: 'Job history', show: canChange && (!!job.data || jobFailed) },
    { value: 'leave', label: 'Leave', show: hasLeave },
    { value: 'salary', label: 'Salary', show: hasSalaryTab },
    { value: 'payslips', label: 'Payslips', show: hasSalaryTab },
    // With that tab only the bank details and who sees the pay are left here.
    { value: 'bank', label: canSeeBank ? 'Bank and pay' : 'Pay', show: canSeeBank || (hasSalaryTab ? canHidePay : canSeePay) },
    { value: 'documents', label: 'Documents', show: canSeeBank && (!!documents.data || documentsFailed) },
    { value: 'login', label: 'Login and phones', show: showLogin || attendance.data === true || attendanceFailed || hasNotice },
    { value: 'history', label: 'History', show: canChange },
  ].filter((tab) => tab.show);
  const [params, setParams] = useSearchParams();
  const tab = tabs.find((t) => t.value === params.get('tab'))?.value ?? 'overview';
  const tabList = useRef<HTMLDivElement>(null);
  // On a narrow window an address can open a tab that is out of sight.
  useEffect(() => { void tabList.current?.querySelector('[data-state="active"]')?.scrollIntoView({ block: 'nearest', inline: 'nearest' }); }, [tab]);
  const panels = 'grid items-start gap-5 outline-none lg:grid-cols-2';

  return (
    <>
      <PageHeader
        crumbs={[{ label: 'HR', to: '/hr' }, { label: 'Employees', to: '/hr/employees' }, { label: employee.name }]}
        title={employee.name}
        subtitle={[employee.employeeCode, employee.designation].filter(Boolean).join(' · ')}
        badge={<><Badge status={EMPLOYEE_STATUS[employee.status ?? 'ACTIVE']} />{!employee.isActive && <Badge status="archived" />}{employee.payHidden && <Badge status="pay-hidden" />}</>}
        actions={(
          <>
            {canSeePay && !hasSalaryTab && <ButtonLink look="secondary" icon="file" to={`/hr/payroll/structures?employee=${encodeURIComponent(employee.id)}`}>Pay</ButtonLink>}
            {canEdit && <ButtonLink icon="edit" to={`/hr/employees/${encodeURIComponent(employee.id)}/edit`} state={FROM_HR}>Edit</ButtonLink>}
          </>
        )}
      />
      <Tabs.Root value={tab} onValueChange={(next) => setParams(next === 'overview' ? {} : { tab: next }, { replace: true })} className="flex flex-col gap-5">
        <Tabs.List ref={tabList} aria-label={employee.name} className="flex overflow-x-auto">{tabs.map((t) => <Tabs.Trigger key={t.value} value={t.value} className={TAB}>{t.label}</Tabs.Trigger>)}</Tabs.List>
        {bankWaits && tab !== 'bank' && (
          <Note icon="clock">{CHANGE_WORDS.bankOfPerson} <TextLink to={`/hr/employees/${encodeURIComponent(employee.id)}?tab=bank`} className="hr-foot-strong">Open Bank and pay</TextLink></Note>
        )}
        <Tabs.Content value="overview" className={panels}>
          <Details title="Personal details" rows={[
            ['Email', employee.email], ['Phone', employee.phone],
            // Only for the people who keep the records; others see how to reach a colleague.
            ...(canChange ? [
              ['Date of birth', day(employee.dateOfBirth)], ['Gender', employee.gender],
              ...(hasNewerParts ? [[relative ? `${relative}'s name` : "Father's or husband's name", employee.fatherOrHusbandName]] satisfies Row[] : []),
              ['Address', employee.address],
            ] satisfies Row[] : []),
            ['Emergency contact', employee.emergencyContact],
          ]} />
          <Details title="Job details" rows={[
            ['Department', employee.department?.name], ['Designation', employee.designation],
            ['Employment type', EMPLOYMENT_TYPES.find((t) => t.value === employee.employmentType)?.label], ['Work location', employee.shop?.shopName],
            ['Reports to', employee.reportsTo ? `${employee.reportsTo.name} (${employee.reportsTo.employeeCode})` : undefined],
            ['Joining date', day(employee.joiningDate)], ['Last working day', day(employee.exitDate)],
            ['Linked login', employee.user ? [employee.user.name, employee.user.email && `(${employee.user.email})`].filter(Boolean).join(' ') : 'None'],
          ]} />
          {canSeeBank && hasNewerParts && <IdNumbersCard employee={employee} canChange={canEdit && !isOwn} />}
          {employee.notes ? <Card><CardTitle>Notes</CardTitle><p className="hr-body whitespace-pre-wrap break-words px-4 pb-4">{employee.notes}</p></Card> : null}
          {canEdit && <div className="lg:col-span-2">{isOwn ? <Note icon="info">{ownRecordNote(!!settings.data)}</Note> : <ArchiveButton employee={employee} job={job.data} login={login.data?.state} />}</div>}
        </Tabs.Content>
        <Tabs.Content value="job" className="outline-none"><JobHistoryTab employee={employee} isOwn={isOwn} /></Tabs.Content>
        {hasLeave && <Tabs.Content value="leave" className="flex flex-col gap-5 outline-none"><LeaveTab person={{ id: employee.id, name: employee.name, employeeCode: employee.employeeCode }} /></Tabs.Content>}
        {hasSalaryTab && <Tabs.Content value="salary" className="outline-none"><SalaryTab employee={employee} isOwn={isOwn} /></Tabs.Content>}
        {hasSalaryTab && <Tabs.Content value="payslips" className="outline-none"><PayslipsTab employee={employee} /></Tabs.Content>}
        <Tabs.Content value="bank" className={panels}>
          {canSeeBank && (
            <BankCard employee={employee} />
          )}
          {canSeePay && !hasSalaryTab && <Details title="Pay" rows={[['Pay basis', PAY_TYPES.find((t) => t.value === employee.payType)?.label], ['Basic pay, for your records', employee.basicSalary ? rupees(employee.basicSalary) : undefined]]} />}
          {canHidePay && <PayHiddenCard employee={employee} />}
        </Tabs.Content>
        <Tabs.Content value="documents" className="outline-none">
          <DocumentsTab employeeId={employee.id} name={employee.name} isOwn={isOwn} canChange={canEdit} hasLeft={hasLeft} />
        </Tabs.Content>
        <Tabs.Content value="login" className="flex flex-col gap-5 outline-none">
          {showLogin && <LoginPanel employeeId={employee.id} name={employee.name} canInvite={canInvite} isOwn={isOwn} isPayHidden={isPayHidden} lastDay={job.data?.lastDay} />}
          {attendance.data && <CheckInCard employeeId={employee.id} name={employee.name} canChange={canEdit && !isOwn} />}
          {attendance.data && canSeeFace && <FaceCard employeeId={employee.id} name={employee.name} />}
          {hasNotice && <NoticeCard employeeId={employee.id} canChange={canEdit && !isOwn} />}
          {attendance.isLoadingError && <LoadProblem what="way of checking in" error={attendance.error} onRetry={() => void attendance.refetch()} />}
        </Tabs.Content>
        {canChange && <Tabs.Content value="history" className="outline-none"><HistoryLines filters={{ employeeId: employee.id }} /></Tabs.Content>}
      </Tabs.Root>
    </>
  );
}

/**
 * Archives or restores the record. A last working day of today or before must be cleared before a restore. With job histories
 * that is taking back the last day, with its reason, and an archived record can take job changes and the login with it.
 */
function ArchiveButton({ employee, job, login }: { employee: Employee; job: EmployeeJob | null | undefined; login: StaffLoginState | undefined }) {
  const update = useUpdateEmployee();
  const today = companyToday();
  const [asking, setAsking] = useState<'archive' | 'clear-last-day' | null>(null);
  // The server saves today only when somebody leaves with this step, not when they had left before.
  const lastDayNote = employee.exitDate ? '' : employee.status === 'EXITED'
    ? 'Set the last working day first, so payroll can pay the last month.'
    : 'Today will be saved as the last working day, and pay runs until then. If it was another day, set that one first.';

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
      // Nobody is on notice without a last day.
      const cleared = { exitDate: null, ...(employee.status === 'ON_NOTICE' && { status: 'ACTIVE' as const }) };
      await update.mutateAsync({ id: employee.id, payload: { isActive: true, ...(clearLastDay && cleared) } });
      showActionSuccess({ message: 'Employee restored' });
      setAsking(null);
    } catch (err: unknown) {
      if (!clearLastDay && getApiErrorCode(err) === 'LAST_DAY_IN_PAST') setAsking('clear-last-day');
      else showActionError({ message: getApiErrorMessage(err, 'Failed to restore employee') });
    }
  }

  return (
    <>
      {employee.isActive
        ? <Button look="secondary" size="small" onClick={() => setAsking('archive')}>Archive this record</Button>
        : <Button look="secondary" size="small" busy={!asking && update.isPending && 'Restoring'} onClick={() => void restore()}>Restore this record</Button>}
      {asking === 'archive' && (
        <Confirm title={`Archive ${employee.name}?`} confirmLabel="Archive" busyLabel="Archiving" danger busy={update.isPending} onClose={() => setAsking(null)} onConfirm={() => void archive()}>
          <p className="hr-body">The record moves to the archived rows and keeps its employee number. {lastDayNote}</p>
          {job && employee.status !== 'EXITED' && <WhatHappens effects={archiveEffects({ name: employee.name, today, job, login })} />}
        </Confirm>
      )}
      {asking === 'clear-last-day' && job && <TakeBackLastDayDialog person={employee} today={today} job={job} onClose={() => setAsking(null)} />}
      {asking === 'clear-last-day' && !job && (
        <Confirm title={`Clear the last working day of ${employee.name}?`} confirmLabel="Clear it and restore" busyLabel="Restoring" busy={update.isPending} onClose={() => setAsking(null)} onConfirm={() => void restore(true)}>
          <p className="hr-body">The last working day is {employee.exitDate ? formatDate(employee.exitDate) : 'over'}. After it this person gets no pay and is not on the roster. If they go on working here, clear it and restore the record.</p>
        </Confirm>
      )}
    </>
  );
}

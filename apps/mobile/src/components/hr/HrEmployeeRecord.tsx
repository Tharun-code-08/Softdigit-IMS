import { router, Stack } from 'expo-router';
import { HrArchive } from '@/components/hr/HrArchive';
import { HrEmployeeHead, HrFactList } from '@/components/hr/HrEmployeePage';
import { HrIdNumbers } from '@/components/hr/HrIdNumbers';
import { HrRows } from '@/components/hr/HrLinks';
import { HrButtons, HrLocked, HrNoScreenshots, HrSection, HrText } from '@/components/hr/HrParts';
import { HrPayHidden } from '@/components/hr/HrPayHidden';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useEmployeeDocuments } from '@/hooks/use-hr-documents';
import { useAccountsOfPerson, usePayStart } from '@/hooks/use-hr-employee-facts';
import { useEmployeeJob } from '@/hooks/use-hr-employees';
import { useShowsLogin, useStaffLogin } from '@/hooks/use-hr-logins';
import { useHrNoticeOn } from '@/hooks/use-hr-notice';
import { useHrLeaveOn, useHrSettingKeys } from '@/hooks/use-hr-setup';
import { useReadOnlyPlan } from '@/hooks/use-plan';
import { jobFacts, ownRecordNote, PAY_HIDDEN_NOTE, personalFacts, recordRights } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import type { HomeRow } from '@/lib/hr/home-rows';
import { employeePath } from '@/lib/hr/hr-links';
import { employeeFormPage } from '@/lib/hr/hr-pages';
import { APP_ACCESS } from '@/lib/hr/login-text';
import { hasWaitingAccount } from '@/lib/hr/pay-types';
import { useAuthStore } from '@/store/authStore';

/** One staff record. What the website has as tabs are rows here, each with a page of its own. The website's EmployeePage. */
export function HrEmployeeRecord({ employee }: { employee: Employee }) {
  const { id } = employee;
  const rights = useHrRights();
  const user = useAuthStore((s) => s.user);
  const readOnly = useReadOnlyPlan();
  const { isOwn, isPayHidden, canChange, canEdit, canSeePay, canSeeBank, canHidePay } = recordRights(employee, rights, user);
  const hasSettings = (useHrSettingKeys(isOwn).data ?? []).length > 0;
  const job = useEmployeeJob(id, canChange);
  const login = useStaffLogin(id, canChange);
  const accounts = useAccountsOfPerson(id, canSeePay && canSeeBank);
  const documents = useEmployeeDocuments(id, canSeeBank);
  // Both belong to the newer parts of HR, and not everybody may read both.
  const hasNewerParts = !!(documents.data ?? job.data);
  const mayEdit = canEdit && !readOnly;

  return (
    <>
      <Stack.Screen options={{ title: employee.name }} />
      {/* The ends of ID numbers stand here, and the whole ones on request. */}
      {canSeeBank ? <HrNoScreenshots /> : null}
      <HrEmployeeHead employee={employee}>
        {mayEdit ? <HrButtons><Button label="Edit" icon="create-outline" size="sm" fullWidth={false} accessibilityLabel={`Edit ${employee.name}`} onPress={() => router.push(employeeFormPage(id))} /></HrButtons> : null}
      </HrEmployeeHead>
      {isPayHidden ? <HrLocked>{PAY_HIDDEN_NOTE}</HrLocked> : null}
      {canEdit && readOnly ? <HrLocked>Your workspace is read-only, so nothing can be changed here.</HrLocked> : null}
      {canSeeBank && hasWaitingAccount(accounts.data) ? <HrSection warning><HrText>Bank details of this person wait for the Owner.</HrText></HrSection> : null}
      <Pages employee={employee} job={job} login={login} documents={documents} sees={{ canChange, canEdit, canSeePay, canSeeBank }} />
      <HrFactList title="Personal details" facts={personalFacts(employee, { canChange, hasNewerParts })} />
      <HrFactList title="Job details" facts={jobFacts(employee)} />
      {canHidePay ? <HrPayHidden employee={employee} canChange={!readOnly} /> : null}
      {canSeeBank && hasNewerParts ? <HrIdNumbers employee={employee} canChange={mayEdit && !isOwn} /> : null}
      {employee.notes ? <HrSection title="Notes"><HrText>{employee.notes}</HrText></HrSection> : null}
      {canEdit && isOwn ? <HrLocked>{ownRecordNote(hasSettings)}</HrLocked> : null}
      {mayEdit && !isOwn ? <HrArchive employee={employee} job={job.data} login={login.data?.state} /> : null}
    </>
  );
}

type Sees = Pick<ReturnType<typeof recordRights>, 'canChange' | 'canEdit' | 'canSeePay' | 'canSeeBank'>;

/** Everything else about the person that there is for whoever is signed in, under the conditions of the website's tabs. */
function Pages({ employee, job, login, documents, sees: { canChange, canEdit, canSeePay, canSeeBank } }: {
  employee: Employee;
  job: ReturnType<typeof useEmployeeJob>;
  login: ReturnType<typeof useStaffLogin>;
  documents: ReturnType<typeof useEmployeeDocuments>;
  sees: Sees;
}) {
  const { id, name } = employee;
  const to = (tab: string) => employeePath(id, tab);
  // In a company with the new payroll the pay has pages of its own. Undefined while nobody knows which one it has: then none of its rows is there.
  const pay = usePayStart(canSeePay);
  const payroll = !canSeePay || pay.data === undefined ? undefined : pay.data === null ? 'BEFORE' : 'NEW';
  const leave = useHrLeaveOn(canEdit);
  const attendance = useHrAttendanceOn();
  const notice = useHrNoticeOn(canChange);
  const state = login.data?.state;
  const hasLogin = useShowsLogin(id, canChange) === true;
  const hasLoginPage = hasLogin || attendance.data === true || attendance.isError || notice.data === true;
  const rows: (HomeRow | false)[] = [
    canChange && (!!job.data || job.isError) && { title: 'Job history', to: to('job') },
    canEdit && leave.data?.available === true && leave.data.from !== null && { title: 'Leave', to: to('leave') },
    payroll === 'NEW' && { title: 'Salary', to: to('salary') },
    payroll === 'NEW' && { title: 'Payslips', to: to('payslips') },
    // Who sees the pay stands on the record itself here.
    (canSeeBank || payroll === 'BEFORE') && { title: canSeeBank ? 'Bank and pay' : 'Pay', to: to('bank') },
    payroll === 'BEFORE' && { title: 'Pay structure', to: `/hr/payroll/structures?employee=${encodeURIComponent(id)}` },
    canSeeBank && (!!documents.data || documents.isError) && { title: 'Documents', to: to('documents') },
    hasLoginPage && { title: 'Login and phones', status: !hasLogin ? undefined : login.data?.phoneWaiting ? 'new-phone' : state && APP_ACCESS[state], to: to('login') },
    canChange && { title: 'Change history', to: to('history') },
  ];
  const shown = rows.filter((row) => row !== false);
  const failed = [job, login, documents, pay, leave, attendance, notice].filter((part) => part.isError && part.data === undefined);
  if (shown.length === 0 && failed.length === 0) return null;
  return (
    <HrSection title={`More about ${name}`}>
      {failed.length > 0 ? <StaleNotice message="Could not load everything about this person." onRetry={() => failed.forEach((part) => void part.refetch())} /> : null}
      <HrRows rows={shown} />
    </HrSection>
  );
}

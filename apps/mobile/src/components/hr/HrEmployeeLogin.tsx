import { DetailSkeleton } from '@/components/DetailSkeleton';
import { HrCheckInWay } from '@/components/hr/HrCheckInWay';
import { HrEmployeeHead } from '@/components/hr/HrEmployeePage';
import { HrFaceCheck } from '@/components/hr/HrFaceCheck';
import { HrNoticeAnswer } from '@/components/hr/HrNoticeAnswer';
import { HrText } from '@/components/hr/HrParts';
import { HrStaffLogin } from '@/components/hr/HrStaffLogin';
import { StaleNotice } from '@/components/StaleNotice';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useNoticeOn } from '@/hooks/use-hr-employee-facts';
import { useEmployeeJob } from '@/hooks/use-hr-employees';
import { useLoginsOn, useShowsLogin } from '@/hooks/use-hr-logins';
import { recordRights } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { useAuthStore } from '@/store/authStore';

/** The website's tab "Login and phones": the login, its phones, and how the person checks in. */
export function HrEmployeeLogin({ employee }: { employee: Employee }) {
  const { id, name } = employee;
  const rights = useHrRights();
  const user = useAuthStore((s) => s.user);
  const { isOwn, isPayHidden, canChange } = recordRights(employee, rights, user);
  const invites = useLoginsOn(canChange).data;
  const hasLogin = useShowsLogin(id, canChange);
  const job = useEmployeeJob(id, canChange);
  const attendance = useHrAttendanceOn();
  const notice = useNoticeOn(canChange);
  const hasNothing = hasLogin === false && invites === false && attendance.data === false && notice.data?.available === false;
  return (
    <>
      <HrEmployeeHead employee={employee} isLink />
      {!canChange && attendance.data === false ? <HrText tone="muted">Logins are for the people who may change staff records.</HrText> : null}
      {canChange && hasNothing ? <HrText tone="muted">The HR phone app is not switched on for your company yet.</HrText> : null}
      {hasLogin === undefined ? <DetailSkeleton /> : null}
      {hasLogin ? <HrStaffLogin employee={employee} canInvite={invites === true} isOwn={isOwn} isPayHidden={isPayHidden} lastDay={job.data?.lastDay} /> : null}
      {attendance.isError && attendance.data === undefined ? <StaleNotice message="Could not load how this person checks in." onRetry={() => void attendance.refetch()} /> : null}
      <HrCheckInWay employeeId={id} name={name} />
      <HrFaceCheck employeeId={id} name={name} />
      {notice.data?.available ? <HrNoticeAnswer employeeId={id} /> : null}
      {notice.isError && notice.data === undefined ? <StaleNotice message="Could not load whether there is a privacy notice." onRetry={() => void notice.refetch()} /> : null}
    </>
  );
}

import { DetailSkeleton } from '@/components/DetailSkeleton';
import { HrEmployeeHead } from '@/components/hr/HrEmployeePage';
import { EMPLOYEE_PLACES } from '@/components/hr/HrEmployeePlaces';
import { HrSection, HrText } from '@/components/hr/HrParts';
import { HrStaffLogin } from '@/components/hr/HrStaffLogin';
import { StaleNotice } from '@/components/StaleNotice';
import { Button } from '@/components/ui';
import { useHrRights } from '@/hooks/use-hr-access';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useNoticeOn } from '@/hooks/use-hr-employee-facts';
import { useEmployeeJob } from '@/hooks/use-hr-employees';
import { useLoginsOn, useShowsLogin } from '@/hooks/use-hr-logins';
import { useHrSettingKeys } from '@/hooks/use-hr-setup';
import { recordRights } from '@/lib/hr/employee-record';
import type { Employee } from '@/lib/hr/employee-types';
import { employeePath } from '@/lib/hr/hr-links';
import { openHrWebsite } from '@/lib/hr/open-page';
import { useAuthStore } from '@/store/authStore';

/** The website's tab "Login and phones": the login, its phones, and how the person checks in. */
export function HrEmployeeLogin({ employee }: { employee: Employee }) {
  const { id, name } = employee;
  const rights = useHrRights();
  const user = useAuthStore((s) => s.user);
  const { isOwn, isPayHidden, canChange, canEdit } = recordRights(employee, rights, user);
  const invites = useLoginsOn(canChange).data;
  const hasLogin = useShowsLogin(id, canChange);
  const job = useEmployeeJob(id, canChange);
  const attendance = useHrAttendanceOn();
  // The setting of the face check is there only while the company has it.
  const hasFaces = (useHrSettingKeys(canEdit).data ?? []).includes('FACE_CHECK') && rights.holds('attendance:private');
  const notice = useNoticeOn(canChange);
  const { checkInWay: CheckInWay, faceCheck: FaceCheck, noticeAnswer: NoticeAnswer } = EMPLOYEE_PLACES;
  const hasNothing = hasLogin === false && invites === false && attendance.data === false && notice.data?.available === false;
  return (
    <>
      <HrEmployeeHead employee={employee} isLink />
      {!canChange && attendance.data === false ? <HrText tone="muted">Logins are for the people who may change staff records.</HrText> : null}
      {canChange && hasNothing ? <HrText tone="muted">The HR phone app is not switched on for your company yet.</HrText> : null}
      {hasLogin === undefined ? <DetailSkeleton /> : null}
      {hasLogin ? <HrStaffLogin employee={employee} canInvite={invites === true} isOwn={isOwn} isPayHidden={isPayHidden} lastDay={job.data?.lastDay} /> : null}
      {attendance.isError && attendance.data === undefined ? <StaleNotice message="Could not load how this person checks in." onRetry={() => void attendance.refetch()} /> : null}
      {CheckInWay ? <CheckInWay employeeId={id} name={name} /> : attendance.data ? <OnWebsite id={id} title="How this person checks in" text="By phone, or HR marks the days." /> : null}
      {FaceCheck ? <FaceCheck employeeId={id} name={name} /> : attendance.data && hasFaces ? <OnWebsite id={id} title="Face check" text="The registered picture, and whether HR has confirmed it." /> : null}
      {NoticeAnswer && notice.data?.available ? <NoticeAnswer employeeId={id} name={name} /> : null}
      {notice.isError && notice.data === undefined ? <StaleNotice message="Could not load whether there is a privacy notice." onRetry={() => void notice.refetch()} /> : null}
    </>
  );
}

/** A part of this page that this app does not have yet. */
const OnWebsite = ({ id, title, text }: { id: string; title: string; text: string }) => (
  <HrSection title={title}>
    <HrText>{text}</HrText>
    <Button label="Open on the website" icon="open-outline" variant="secondary" size="sm" fullWidth={false} accessibilityLabel={`${title}, on the website`} onPress={() => openHrWebsite(employeePath(id, 'login'))} />
  </HrSection>
);

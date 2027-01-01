import { useHrRights } from '@/hooks/use-hr-access';
import { useSectionLinks } from '@/hooks/use-apps';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useHrNoticeOn } from '@/hooks/use-hr-notice';
import { useNeedsRolesPage } from '@/hooks/use-hr-roles';
import { useHrLeaveOn, useHrSettingKeys } from '@/hooks/use-hr-setup';
import type { PhoneLink } from '@/lib/apps/manifest';
import { showsHrPage } from '@/lib/hr/hr-menu';

/** The HR pages of this app that are for whoever is signed in. `hasSettings`: the company has the newer parts of HR. */
export function useHrPages(hasSettings: boolean): { links: PhoneLink[]; isKnown: boolean; hasApprovals: boolean; retry: (() => void) | null } {
  const links = useSectionLinks('hr', 'hr-people');
  const { answersApprovals, changePeople, holds } = useHrRights();
  // The roster is there for whoever may look at the staff.
  const attendance = useHrAttendanceOn(holds('employee:read'));
  const leave = useHrLeaveOn(answersApprovals);
  const settings = useHrSettingKeys(answersApprovals);
  const needsRoles = useNeedsRolesPage();
  // Also for somebody who may look at the staff and not change them.
  const notice = useHrNoticeOn(holds('employee:write'));
  const parts = [attendance, leave, settings, notice];
  const failed = parts.filter((part) => part.isError && part.data === undefined);
  const hasApprovals = answersApprovals && attendance.data === true;
  const has = { answersApprovals, changePeople, hasAttendance: attendance.data === true, hasLeave: leave.data?.available === true, hasSettings, closesMonths: settings.data?.includes('CLOSE_FROM') === true, hasNotice: notice.data === true, needsRoles };
  return {
    links: links.filter(({ id }) => showsHrPage(id, has)),
    isKnown: !answersApprovals || attendance.data !== undefined,
    hasApprovals,
    // Nobody is left to think that the company does not have a part of HR.
    retry: failed.length > 0 ? () => failed.forEach((part) => void part.refetch()) : null,
  };
}

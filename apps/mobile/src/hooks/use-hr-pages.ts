import { useHrRights } from '@/hooks/use-hr-access';
import { useSectionLinks } from '@/hooks/use-apps';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useNeedsRolesPage } from '@/hooks/use-hr-roles';
import { useHrLeaveOn, useHrSettingKeys } from '@/hooks/use-hr-setup';
import type { PhoneLink } from '@/lib/apps/manifest';
import { showsHrPage } from '@/lib/hr/hr-menu';

/** The HR pages of this app that are for whoever is signed in. `hasSettings`: the company has the newer parts of HR. */
export function useHrPages(hasSettings: boolean): { links: PhoneLink[]; isKnown: boolean; hasApprovals: boolean; retry: (() => void) | null } {
  const links = useSectionLinks('hr', 'hr-people');
  const { answersApprovals, changePeople } = useHrRights();
  const attendance = useHrAttendanceOn(answersApprovals);
  const leave = useHrLeaveOn(answersApprovals);
  const settings = useHrSettingKeys(answersApprovals);
  const needsRoles = useNeedsRolesPage();
  const parts = [attendance, leave, settings];
  const hasApprovals = answersApprovals && attendance.data === true;
  const has = { answersApprovals, changePeople, hasAttendance: hasApprovals, hasLeave: leave.data?.available === true, hasSettings, closesMonths: settings.data?.includes('CLOSE_FROM') === true, needsRoles };
  return {
    links: links.filter(({ id }) => showsHrPage(id, has)),
    isKnown: !answersApprovals || attendance.data !== undefined,
    hasApprovals,
    // Nobody is left to think that the company does not have a part of HR.
    retry: answersApprovals && parts.some((part) => part.isError && part.data === undefined) ? () => parts.forEach((part) => void (part.data === undefined && part.refetch())) : null,
  };
}

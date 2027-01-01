import { useHrRights } from '@/hooks/use-hr-access';
import { useSectionLinks } from '@/hooks/use-apps';
import { useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import type { PhoneLink } from '@/lib/apps/manifest';
import { showsHrPage } from '@/lib/hr/hr-menu';

/** The HR pages of this app that are for whoever is signed in. `hasSettings`: the company has the newer parts of HR. */
export function useHrPages(hasSettings: boolean): { links: PhoneLink[]; isKnown: boolean; hasApprovals: boolean; retry: (() => void) | null } {
  const links = useSectionLinks('hr', 'hr-people');
  const { answersApprovals, changePeople } = useHrRights();
  const attendance = useHrAttendanceOn(answersApprovals);
  const hasApprovals = answersApprovals && attendance.data === true;
  return {
    links: links.filter(({ id }) => showsHrPage(id, { answersApprovals, changePeople, hasAttendance: hasApprovals, hasSettings })),
    isKnown: !answersApprovals || attendance.data !== undefined,
    hasApprovals,
    // Nobody is left to think that there are no approvals.
    retry: answersApprovals && attendance.isError && attendance.data === undefined ? () => void attendance.refetch() : null,
  };
}

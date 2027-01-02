import { useHrOpen, useHrRights } from '@/hooks/use-hr-access';
import { useHrApprovalCounts, useHrAttendanceOn } from '@/hooks/use-hr-approvals';
import { useInFront } from '@/hooks/use-in-front';
import type { Count } from '@/lib/home/blocks';

/**
 * How many wait for an answer in HR, for the menus outside it. Asked on the same terms as the HR pages themselves; null
 * while HR is closed for this sign-in, while it is not known, and for somebody who does not answer what waits there. Use it
 * only where HR is offered to the person, and in a component that is there only while the number can be seen.
 */
export function useHrWaiting(): number | null {
  const { open } = useHrOpen();
  const { answersApprovals } = useHrRights();
  const asks = open && answersApprovals;
  const attendance = useHrAttendanceOn(asks);
  const counts = useHrApprovalCounts({ enabled: asks && attendance.data === true });
  // What was asked for before stays there while nothing is asked any more.
  return asks && attendance.data === true ? (counts.data?.total ?? null) : null;
}

/**
 * The same for the Home of another app, which stays open all day: it asks without a clock, and only while it is in front. 0 as well for somebody who does not answer what
 * waits there, and where nothing of HR asks for an answer. Null while nobody can say, such as without the lock of this app. Use it on the same terms.
 */
export function useHrWaitingOnHome(): Count {
  const outside = { isAsked: useInFront() };
  const { open, access } = useHrOpen(outside);
  const { answersApprovals } = useHrRights();
  const asks = open && answersApprovals;
  const attendance = useHrAttendanceOn(asks, outside);
  const counts = useHrApprovalCounts({ enabled: asks && attendance.data === true, outside });
  if (!open) return access.isLoading ? undefined : null;
  if (!answersApprovals || attendance.data === false) return 0;
  // An older 0 would pass for that of now.
  if (attendance.isError || counts.isError) return counts.data?.total || null;
  return counts.data?.total;
}

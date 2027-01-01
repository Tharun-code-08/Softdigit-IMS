import { useHrOpen, useHrRights } from '@/hooks/use-hr-access';
import { useHrApprovalCounts, useHrAttendanceOn } from '@/hooks/use-hr-approvals';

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

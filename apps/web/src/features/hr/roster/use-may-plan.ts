import { hasPermission } from '@/lib/permissions';
import { useAuthStore } from '@/store/authStore';
import { useHrCan } from '../door/use-hr-can';

/**
 * Shops, shifts, holidays and the roster are changed by whoever may change staff records, and with an HR role in the
 * company only by the Owner and HR. `isToldWhy`: somebody who could do it before the company had the role.
 */
export function useMayPlan(): { mayPlan: boolean; isToldWhy: boolean } {
  const mayWrite = useAuthStore((s) => hasPermission(s.user, 'employee:write'));
  const { changePeople } = useHrCan();
  return { mayPlan: mayWrite && changePeople, isToldWhy: mayWrite && !changePeople };
}

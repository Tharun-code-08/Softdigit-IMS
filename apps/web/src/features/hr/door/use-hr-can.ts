import { hasHrMark, useHrRoles } from '@/hooks/use-hr-roles';
import { useHrDoor, type HrCan } from '@/lib/hr-door';
import { isOwnerUser } from '@/lib/roles';
import { useAuthStore } from '@/store/authStore';

/** What this person may do in HR, as the server says. Until it has answered: what was so before companies had an HR role. */
export function useHrCan(): Required<HrCan> {
  const can = useHrDoor((s) => s.access?.can);
  const isOwner = useAuthStore((s) => s.user?.role) === 'OWNER';
  return {
    changePeople: can?.changePeople ?? true,
    showCode: can?.showCode ?? isOwner,
    approvePhone: can?.approvePhone ?? isOwner,
    giveHr: can?.giveHr ?? false,
  };
}

/** The Owner and whoever works for HR, by who they are: only they are told what is proposed about PF and ESI, and of a disability. */
export const useIsOwnerOrHr = () => useAuthStore((s) => isOwnerUser(s.user) || s.user?.isHr === true);

/** Whether the company has an HR role. Somebody who may not change people is told so only then. */
export const useHasHrRole = () => useHrDoor(({ access }) => !!access && (access.applies || access.can?.changePeople === false));

/** Whether the Owner has something to do on the page of the roles. While the HR role is switched off: only to take away what somebody still has. */
export function useNeedsRolesPage(): boolean {
  const hasHrRole = useHasHrRole();
  const { giveHr } = useHrCan();
  const roles = useHrRoles(giveHr && !hasHrRole);
  return giveHr && (hasHrRole || !!roles.data?.people.some(hasHrMark) || !!roles.data?.invitations?.length);
}

/** Whether the Owner has hidden the pay of this person from whoever is signed in. */
export function useIsPayHiddenFromMe(employee: { payHidden?: boolean } | null | undefined): boolean {
  const isOwner = useAuthStore((s) => isOwnerUser(s.user));
  return !isOwner && employee?.payHidden === true;
}

type OwnedRecord = { id?: string; userId?: string | null; user?: { id: string } | null } | null | undefined;

/** For the rows of a list: tells a record that is the signed-in person's own, which only the Owner may change where it touches pay. */
export function useOwnRecord(): (employee: OwnedRecord) => boolean {
  const user = useAuthStore((s) => s.user);
  const ownId = useHrDoor((s) => s.access?.ownEmployeeId);
  const hasHrRole = useHasHrRole();
  return (employee) => {
    if (!hasHrRole || !user || user.role === 'OWNER' || !employee) return false;
    return (employee.user?.id ?? employee.userId) === user.id || (!!ownId && employee.id === ownId);
  };
}

/** The same for one record. */
export const useIsOwnRecord = (employee: OwnedRecord): boolean => useOwnRecord()(employee);

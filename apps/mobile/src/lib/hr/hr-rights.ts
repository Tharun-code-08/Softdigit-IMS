import type { HrAccess, HrCan } from '@/lib/hr/hr-door';
import type { AuthUser } from '@/store/authStore';

/**
 * What a person may do in HR. It comes from the rights the server lists for this login and from its answer about HR
 * (`can`), never from the role alone: an Admin has neither the private details nor the pay of the staff. So HR does not
 * use lib/permissions, where an Admin may do everything. Pure rules, tested in hr-rights.test.ts.
 */
export const HR_RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'] as const;
export type HrRight = (typeof HR_RIGHTS)[number];

export const isHrRight = (permission: string): permission is HrRight => (HR_RIGHTS as readonly string[]).includes(permission);

type Login = Pick<AuthUser, 'role' | 'permissions' | 'isHr'> | null | undefined;

export function holdsHrRight(user: Login, right: HrRight): boolean {
  return !!user && (user.permissions.includes('*') || user.permissions.includes(right));
}

export type HrRights = Required<HrCan> & {
  holds: (right: HrRight) => boolean;
  /** By who the person is, for what only these two are told. */
  isOwnerOrHr: boolean;
  /** Whether the person answers what waits in Approvals. Each line still says what only the Owner can decide. */
  answersApprovals: boolean;
  ownEmployeeId: string | null;
  /** The company has an HR role. */
  hasHrRole: boolean;
  /** The own record of the person, which only the Owner may change where it touches pay. Never of the Owner. */
  isOwnRecord: (employeeId: string) => boolean;
};

/** Until the server has said what the person `can` do, nothing. */
export function hrRights(user: Login, access: (Pick<HrAccess, 'can' | 'ownEmployeeId'> & Partial<Pick<HrAccess, 'applies'>>) | null): HrRights {
  const can = access?.can;
  const changePeople = can?.changePeople === true;
  const ownEmployeeId = access?.ownEmployeeId ?? null;
  // Where there is none, nobody who holds the right to change staff records is kept from it.
  const hasHrRole = access?.applies === true || can?.changePeople === false;
  return {
    changePeople,
    showCode: can?.showCode === true,
    approvePhone: can?.approvePhone === true,
    giveHr: can?.giveHr === true,
    holds: (right) => holdsHrRight(user, right),
    isOwnerOrHr: user?.role === 'OWNER' || user?.isHr === true,
    answersApprovals: changePeople && holdsHrRight(user, 'employee:write'),
    ownEmployeeId,
    hasHrRole,
    isOwnRecord: (employeeId) => hasHrRole && user?.role !== 'OWNER' && employeeId === ownEmployeeId,
  };
}

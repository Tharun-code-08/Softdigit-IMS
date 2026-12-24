import type { AuthUser } from '@/store/authStore';

/**
 * What only the Owner can give (salaries, payroll, bank and ID numbers, photos and map points of check-ins). An Admin has
 * every other permission, but these only when the server lists them. Same names as OWNER_GRANTED_PERMISSIONS in the API.
 */
export const OWNER_GRANTED_PERMISSIONS: readonly string[] = ['employee:private', 'payroll:read', 'payroll:manage', 'attendance:private'];

export function hasPermission(user: AuthUser | null | undefined, permission: string) {
  if (!user) return false;
  if (user.role === 'OWNER' || (user.role === 'ADMIN' && !OWNER_GRANTED_PERMISSIONS.includes(permission))) return true;
  return user.permissions.includes(permission);
}

export function hasAnyPermission(user: AuthUser | null | undefined, ...permissions: string[]) {
  return permissions.some((permission) => hasPermission(user, permission));
}


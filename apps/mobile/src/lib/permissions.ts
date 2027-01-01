import type { AuthUser } from '@/store/authStore';

export function hasPermission(user: AuthUser | null | undefined, permission: string) {
  if (!user) return false;
  if (user.role === 'ADMIN' || user.role === 'OWNER') return true;
  return user.permissions.includes(permission);
}

/** Any one of these is enough. */
export function hasAnyPermission(user: AuthUser | null | undefined, ...permissions: string[]) {
  return permissions.some((permission) => hasPermission(user, permission));
}

/** Whether the person may make invoices, credit notes and supplier bills (the server's shop:write or billing:write). */
export function canMakeBills(user: AuthUser | null | undefined) {
  return hasPermission(user, 'shop:write') || hasPermission(user, 'billing:write');
}

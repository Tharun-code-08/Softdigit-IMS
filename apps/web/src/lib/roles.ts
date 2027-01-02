import type { AuthUser } from '@/store/authStore';

export type SystemRoleName =
  | 'OWNER'
  | 'ADMIN'
  | 'INVENTORY_MANAGER'
  | 'PURCHASE_MANAGER'
  | 'SALES'
  | 'EMPLOYEE'
  | 'WAREHOUSE_STAFF'
  | 'VIEWER'
  | 'VENDOR'
  | 'SHOP_USER'
  | 'ACCOUNTANT'
  | 'SUPERVISOR';

export function normalizeRole(role: string | null | undefined): string {
  return String(role ?? '').toUpperCase();
}

export function isOwnerUser(user: AuthUser | null | undefined): boolean {
  return normalizeRole(user?.role) === 'OWNER';
}

export function isOrgAdminUser(user: AuthUser | null | undefined): boolean {
  const role = normalizeRole(user?.role);
  return role === 'OWNER' || role === 'ADMIN';
}

/** Somebody who works for HR alone: the site opens the HR pages and their own account for them, and nothing else. */
export function worksOnlyForHr(user: AuthUser | null | undefined): boolean {
  return normalizeRole(user?.role) === 'STAFF' && user?.isHr === true;
}

/** SaaS platform super-admin (email allowlist), not tenant org admin. */
export function isPlatformAdminUser(user: AuthUser | null | undefined): boolean {
  return user?.isPlatformAdmin === true;
}

/** @deprecated Use isOrgAdminUser */
export function isAdminUser(user: AuthUser | null | undefined): boolean {
  return isOrgAdminUser(user);
}

export function isInventoryManagerUser(user: AuthUser | null | undefined): boolean {
  return normalizeRole(user?.role) === 'INVENTORY_MANAGER';
}

const SHOP_SCOPED_ROLES = new Set(['SHOP_USER', 'WAREHOUSE_STAFF', 'EMPLOYEE', 'SALES', 'VIEWER', 'SUPERVISOR', 'VENDOR']);

/** Works in the home shop and the shops somebody adds. Every other role works in all shops of the company. */
export function isShopScopedRole(role: string | null | undefined): boolean {
  return SHOP_SCOPED_ROLES.has(normalizeRole(role));
}

export function isShopScopedUser(user: AuthUser | null | undefined): boolean {
  return isShopScopedRole(user?.role) && !!user?.shopId;
}

export function roleDisplayLabel(role: string | null | undefined): string {
  const map: Record<string, string> = {
    OWNER: 'Owner',
    ADMIN: 'Admin',
    INVENTORY_MANAGER: 'Inventory manager',
    PURCHASE_MANAGER: 'Purchase manager',
    SALES: 'Sales',
    EMPLOYEE: 'Employee',
    WAREHOUSE_STAFF: 'Warehouse staff',
    VIEWER: 'Viewer / auditor',
    VENDOR: 'Vendor / supplier',
    SHOP_USER: 'Warehouse staff',
    ACCOUNTANT: 'Accountant',
    SUPERVISOR: 'Supervisor',
  };
  const key = normalizeRole(role);
  return map[key] ?? key.replace(/_/g, ' ').toLowerCase();
}

export function dashboardHomePath(role: string | null | undefined): string {
  switch (normalizeRole(role)) {
    case 'OWNER':
    case 'ADMIN':
      return '/dashboard';
    case 'INVENTORY_MANAGER':
    case 'SUPERVISOR':
      return '/warehouse';
    case 'PURCHASE_MANAGER':
      return '/purchase-orders';
    case 'SALES':
      return '/sales';
    case 'WAREHOUSE_STAFF':
    case 'SHOP_USER':
      return '/goods-receipts';
    case 'EMPLOYEE':
      return '/products';
    case 'VIEWER':
      return '/reports';
    case 'ACCOUNTANT':
      return '/accounting';
    case 'VENDOR':
      return '/supplier-portal';
    default:
      return '/products';
  }
}

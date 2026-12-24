import { describe, expect, it } from 'vitest';
import type { AuthUser } from '@/store/authStore';
import { hasAnyPermission, hasPermission } from './permissions';

const user = (role: string, permissions: string[] = []) => ({ role, permissions }) as unknown as AuthUser;

describe('hasPermission', () => {
  it('gives an Admin everything but what only the Owner can give', () => {
    expect(hasPermission(user('ADMIN'), 'settings:write')).toBe(true);
    for (const permission of ['payroll:read', 'payroll:manage', 'employee:private', 'attendance:private']) {
      expect(hasPermission(user('ADMIN'), permission)).toBe(false);
      expect(hasPermission(user('OWNER'), permission)).toBe(true);
      expect(hasPermission(user('ACCOUNTANT', [permission]), permission)).toBe(true);
    }
    expect(hasAnyPermission(user('ADMIN'), 'payroll:read', 'payroll:manage')).toBe(false);
    expect(hasAnyPermission(user('ADMIN'), 'payroll:read', 'shop:read')).toBe(true);
  });
});

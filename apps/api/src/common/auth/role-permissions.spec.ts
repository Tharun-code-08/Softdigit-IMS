import { BadRequestException } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import { assertValidPermissions, resolveRolePermissions, rolePermissionsKey } from './role-permissions';

function prismaWith(value: unknown) {
  return { systemSetting: { findUnique: jest.fn().mockResolvedValue(value === undefined ? null : { value }) } };
}

describe('resolveRolePermissions', () => {
  const sales = { name: RoleName.SALES, permissions: ['quote:read'] };

  it('uses the company override when one exists', async () => {
    const prisma = prismaWith({ SALES: ['quote:read', 'quote:write'] });
    await expect(resolveRolePermissions(prisma, 'co-1', sales)).resolves.toEqual(['quote:read', 'quote:write']);
    expect(prisma.systemSetting.findUnique).toHaveBeenCalledWith({ where: { key: rolePermissionsKey('co-1') } });
  });

  it('falls back to the shared role row', async () => {
    await expect(resolveRolePermissions(prismaWith(undefined), 'co-1', sales)).resolves.toEqual(['quote:read']);
  });

  it('ignores overrides for Owner and Admin', async () => {
    const prisma = prismaWith({ OWNER: [] });
    const owner = { name: RoleName.OWNER, permissions: ['user:manage'] };
    await expect(resolveRolePermissions(prisma, 'co-1', owner)).resolves.toEqual(['user:manage']);
    expect(prisma.systemSetting.findUnique).not.toHaveBeenCalled();
  });

  it('skips the lookup without a company', async () => {
    const prisma = prismaWith({ SALES: [] });
    await expect(resolveRolePermissions(prisma, null, sales)).resolves.toEqual(['quote:read']);
  });

  it('opens GST and TDS for a list saved before Compliance had its own permissions', async () => {
    // A company list an older app saved: it knows the accounting names only.
    const accountant = { name: RoleName.ACCOUNTANT, permissions: ['accounting:read'] };
    const saved = prismaWith({ ACCOUNTANT: ['accounting:read', 'accounting:tax', 'shop:read'] });
    await expect(resolveRolePermissions(saved, 'co-1', accountant)).resolves.toEqual(['accounting:read', 'accounting:tax', 'shop:read', 'compliance:read', 'compliance:write']);
    // The shared row and the locked roles get the same treatment.
    await expect(resolveRolePermissions(prismaWith(undefined), 'co-1', accountant)).resolves.toEqual(['accounting:read', 'compliance:read']);
    const owner = { name: RoleName.OWNER, permissions: ['accounting:report'] };
    await expect(resolveRolePermissions(prismaWith(undefined), 'co-1', owner)).resolves.toEqual(['accounting:report', 'compliance:report']);
    // A compliance-only role stays compliance-only.
    const consultant = prismaWith({ SALES: ['compliance:read', 'compliance:report'] });
    await expect(resolveRolePermissions(consultant, 'co-1', sales)).resolves.toEqual(['compliance:read', 'compliance:report']);
  });
});

describe('assertValidPermissions', () => {
  it('rejects wildcards and malformed entries', () => {
    expect(() => assertValidPermissions(['*'])).toThrow(BadRequestException);
    expect(() => assertValidPermissions(['quote'])).toThrow(BadRequestException);
    expect(() => assertValidPermissions(['quote:read', 'report:export'])).not.toThrow();
  });
});

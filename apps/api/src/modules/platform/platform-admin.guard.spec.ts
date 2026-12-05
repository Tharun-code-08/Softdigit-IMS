import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from './platform-admin.guard';

const ALLOWLIST = 'root@platform.test, ops@platform.test';

function contextFor(user: Partial<RequestUser> | undefined): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => ({ user }) }) } as unknown as ExecutionContext;
}

/** These cases are about the allowlist; two-step verification has its own cases below. */
function guard(...args: [allowlist?: string | undefined]): PlatformAdminGuard {
  // Distinguish "no argument" (use the default list) from an explicit undefined (unset).
  const allowlist = args.length === 0 ? ALLOWLIST : args[0];
  const values: Record<string, string | undefined> = { PLATFORM_ADMIN_EMAILS: allowlist, PLATFORM_ADMIN_MFA_REQUIRED: 'false' };
  return new PlatformAdminGuard({ get: jest.fn((key: string) => values[key]) } as any, {} as any);
}

function mfaGuard(account: { isActive: boolean; mfaEnabled: boolean; deletedAt: Date | null } | null, required?: string) {
  const findUnique = jest.fn().mockResolvedValue(account);
  const values: Record<string, string | undefined> = { PLATFORM_ADMIN_EMAILS: ALLOWLIST, PLATFORM_ADMIN_MFA_REQUIRED: required };
  return { findUnique, guard: new PlatformAdminGuard({ get: jest.fn((key: string) => values[key]) } as any, { user: { findUnique } } as any) };
}

const tenantOwner: Partial<RequestUser> = {
  id: 'u-1',
  email: 'owner@shop.in',
  role: RoleName.OWNER,
  companyId: 'co-1',
  permissions: ['*'],
};

describe('PlatformAdminGuard', () => {
  let previousEnv: string | undefined;
  beforeEach(() => {
    // parsePlatformAdminEmails falls back to process.env; keep it out of these cases.
    previousEnv = process.env.PLATFORM_ADMIN_EMAILS;
    delete process.env.PLATFORM_ADMIN_EMAILS;
  });
  afterEach(() => {
    if (previousEnv !== undefined) process.env.PLATFORM_ADMIN_EMAILS = previousEnv;
  });

  it('lets an allowlisted email through, ignoring case and padding', () => {
    expect(guard().canActivate(contextFor({ ...tenantOwner, email: ' Ops@Platform.TEST ' }))).toBe(true);
  });

  it('refuses a tenant Owner with every permission', () => {
    expect(() => guard().canActivate(contextFor(tenantOwner))).toThrow(ForbiddenException);
  });

  it('ignores an isPlatformAdmin flag on the request user', () => {
    const forged = { ...tenantOwner, isPlatformAdmin: true } as Partial<RequestUser>;
    expect(() => guard().canActivate(contextFor(forged))).toThrow(ForbiddenException);
  });

  it('refuses a request with no user or no email', () => {
    expect(() => guard().canActivate(contextFor(undefined))).toThrow(ForbiddenException);
    expect(() => guard().canActivate(contextFor({ ...tenantOwner, email: '' }))).toThrow(ForbiddenException);
  });

  it('refuses everyone when the allowlist is empty or unset', () => {
    const admin = { ...tenantOwner, email: 'root@platform.test' };
    expect(() => guard('').canActivate(contextFor(admin))).toThrow(ForbiddenException);
    expect(() => guard(undefined).canActivate(contextFor(admin))).toThrow(ForbiddenException);
  });

  it('refuses an allowlisted admin during a tenant support session', () => {
    const admin = { ...tenantOwner, email: 'root@platform.test', supportSessionId: 'support-1' };
    expect(() => guard().canActivate(contextFor(admin))).toThrow(ForbiddenException);
  });

  it('does not match on a substring or a different domain', () => {
    for (const email of ['root@platform.test.evil.io', 'xroot@platform.test', 'root@platform', 'root@platform.test,']) {
      expect(() => guard().canActivate(contextFor({ ...tenantOwner, email }))).toThrow(ForbiddenException);
    }
  });

  describe('two-step verification', () => {
    const admin = { ...tenantOwner, id: 'admin-1', email: 'root@platform.test' };

    it('is required by default and read from the account, not the token', async () => {
      const { guard: g, findUnique } = mfaGuard({ isActive: true, mfaEnabled: true, deletedAt: null });
      await expect(g.canActivate(contextFor(admin))).resolves.toBe(true);
      expect(findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'admin-1' } }));
    });

    it('refuses an allowlisted admin without two-step verification', async () => {
      const { guard: g } = mfaGuard({ isActive: true, mfaEnabled: false, deletedAt: null });
      await expect(g.canActivate(contextFor(admin))).rejects.toMatchObject({ response: { code: 'PLATFORM_ADMIN_MFA_REQUIRED' } });
    });

    it('refuses a deactivated, deleted or missing account', async () => {
      for (const account of [{ isActive: false, mfaEnabled: true, deletedAt: null }, { isActive: true, mfaEnabled: true, deletedAt: new Date() }, null]) {
        await expect(mfaGuard(account).guard.canActivate(contextFor(admin))).rejects.toBeInstanceOf(ForbiddenException);
      }
    });

    it('checks the allowlist before reading the account', () => {
      const { guard: g, findUnique } = mfaGuard({ isActive: true, mfaEnabled: true, deletedAt: null });
      expect(() => g.canActivate(contextFor(tenantOwner))).toThrow(ForbiddenException);
      expect(findUnique).not.toHaveBeenCalled();
    });

    it('can be turned off only by setting PLATFORM_ADMIN_MFA_REQUIRED to false', async () => {
      expect(mfaGuard({ isActive: true, mfaEnabled: false, deletedAt: null }, ' FALSE ').guard.canActivate(contextFor(admin))).toBe(true);
      for (const value of ['true', 'no', '0', '']) {
        await expect(mfaGuard({ isActive: true, mfaEnabled: false, deletedAt: null }, value).guard.canActivate(contextFor(admin))).rejects.toBeInstanceOf(ForbiddenException);
      }
    });
  });
});

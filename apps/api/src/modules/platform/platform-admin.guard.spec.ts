import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from './platform-admin.guard';

const ALLOWLIST = 'root@platform.test, ops@platform.test';

function contextFor(user: Partial<RequestUser> | undefined, route = '/api/v1/platform/ops/health?token=secret'): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => ({ user, route: { path: '/api/v1/platform/ops/health' }, originalUrl: route }) }) } as unknown as ExecutionContext;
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

  it('lets an allowlisted email through, ignoring case and padding', async () => {
    await expect(guard().canActivate(contextFor({ ...tenantOwner, email: ' Ops@Platform.TEST ' }))).resolves.toBe(true);
  });

  it('refuses a tenant Owner with every permission', async () => {
    await expect(guard().canActivate(contextFor(tenantOwner))).rejects.toThrow(ForbiddenException);
  });

  it('ignores an isPlatformAdmin flag on the request user', async () => {
    const forged = { ...tenantOwner, isPlatformAdmin: true } as Partial<RequestUser>;
    await expect(guard().canActivate(contextFor(forged))).rejects.toThrow(ForbiddenException);
  });

  it('refuses a request with no user or no email', async () => {
    await expect(guard().canActivate(contextFor(undefined))).rejects.toThrow(ForbiddenException);
    await expect(guard().canActivate(contextFor({ ...tenantOwner, email: '' }))).rejects.toThrow(ForbiddenException);
  });

  it('refuses everyone when the allowlist is empty or unset', async () => {
    const admin = { ...tenantOwner, email: 'root@platform.test' };
    await expect(guard('').canActivate(contextFor(admin))).rejects.toThrow(ForbiddenException);
    await expect(guard(undefined).canActivate(contextFor(admin))).rejects.toThrow(ForbiddenException);
  });

  it('refuses an allowlisted admin during a tenant support session', async () => {
    const admin = { ...tenantOwner, email: 'root@platform.test', supportSessionId: 'support-1' };
    await expect(guard().canActivate(contextFor(admin))).rejects.toThrow(ForbiddenException);
  });

  it('does not match on a substring or a different domain', async () => {
    for (const email of ['root@platform.test.evil.io', 'xroot@platform.test', 'root@platform', 'root@platform.test,']) {
      await expect(guard().canActivate(contextFor({ ...tenantOwner, email }))).rejects.toThrow(ForbiddenException);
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

    it('refuses a phone sign-in that came back by itself: nobody passed two-step in it', async () => {
      const ask = (restoredFromId: string | null, from: Partial<RequestUser>) => {
        const session = { findUnique: jest.fn().mockResolvedValue({ restoredFromId }) };
        const user = { findUnique: jest.fn().mockResolvedValue({ isActive: true, mfaEnabled: true, deletedAt: null }) };
        const g = new PlatformAdminGuard({ get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? ALLOWLIST : undefined)) } as any, { user, session } as any);
        return { session, answer: g.canActivate(contextFor({ ...admin, ...from })) };
      };
      const phone = { appDeviceId: 'phone-2', sessionId: 's2' };
      await expect(ask('s1', phone).answer).rejects.toMatchObject({ response: { code: 'SIGN_IN_AGAIN' } });
      await expect(ask(null, phone).answer).resolves.toBe(true);
      const website = ask(null, { sessionId: 's3' });
      await expect(website.answer).resolves.toBe(true);
      expect(website.session.findUnique).not.toHaveBeenCalled();
    });

    it('checks the allowlist before reading the account', async () => {
      const { guard: g, findUnique } = mfaGuard({ isActive: true, mfaEnabled: true, deletedAt: null });
      await expect(g.canActivate(contextFor(tenantOwner))).rejects.toThrow(ForbiddenException);
      expect(findUnique).not.toHaveBeenCalled();
    });

    it('can be turned off only by setting PLATFORM_ADMIN_MFA_REQUIRED to false', async () => {
      await expect(mfaGuard({ isActive: true, mfaEnabled: false, deletedAt: null }, ' FALSE ').guard.canActivate(contextFor(admin))).resolves.toBe(true);
      for (const value of ['true', 'no', '0', '']) {
        await expect(mfaGuard({ isActive: true, mfaEnabled: false, deletedAt: null }, value).guard.canActivate(contextFor(admin))).rejects.toBeInstanceOf(ForbiddenException);
      }
    });
  });

  describe('records each refusal as a security event (release 8)', () => {
    function recordingGuard(values: Record<string, string | undefined>, account: unknown = null) {
      const record = jest.fn().mockResolvedValue(undefined);
      const g = new PlatformAdminGuard({ get: jest.fn((key: string) => values[key]) } as any, { user: { findUnique: jest.fn().mockResolvedValue(account) } } as any, { record } as any);
      return { g, record };
    }

    it('keeps the account id, a reason code and the route pattern, never the address', async () => {
      const { g, record } = recordingGuard({ PLATFORM_ADMIN_EMAILS: ALLOWLIST, PLATFORM_ADMIN_MFA_REQUIRED: 'false' });
      await expect(g.canActivate(contextFor(tenantOwner))).rejects.toThrow(ForbiddenException);
      expect(record).toHaveBeenCalledWith({ kind: 'platform_admin_denied', userId: 'u-1', companyId: 'co-1', path: '/api/v1/platform/ops/health', detail: 'NOT_PLATFORM_ADMIN' });
      expect(JSON.stringify(record.mock.calls)).not.toContain('owner@shop.in');
    });

    it('records why an allowlisted admin was refused', async () => {
      const admin = { ...tenantOwner, email: 'root@platform.test' };
      const mfa = recordingGuard({ PLATFORM_ADMIN_EMAILS: ALLOWLIST }, { isActive: true, mfaEnabled: false, deletedAt: null });
      await expect(mfa.g.canActivate(contextFor(admin))).rejects.toThrow(ForbiddenException);
      expect(mfa.record.mock.calls[0][0].detail).toBe('PLATFORM_ADMIN_MFA_REQUIRED');

      const support = recordingGuard({ PLATFORM_ADMIN_EMAILS: ALLOWLIST, PLATFORM_ADMIN_MFA_REQUIRED: 'false' });
      await expect(support.g.canActivate(contextFor({ ...admin, supportSessionId: 's-1' }))).rejects.toThrow(ForbiddenException);
      expect(support.record.mock.calls[0][0].detail).toBe('PLATFORM_SUPPORT_SESSION');

      const unset = recordingGuard({ PLATFORM_ADMIN_EMAILS: '', PLATFORM_ADMIN_MFA_REQUIRED: 'false' });
      await expect(unset.g.canActivate(contextFor(admin))).rejects.toThrow(ForbiddenException);
      expect(unset.record.mock.calls[0][0].detail).toBe('PLATFORM_ALLOWLIST_UNSET');
    });

    it('records nothing when access is allowed', async () => {
      const { g, record } = recordingGuard({ PLATFORM_ADMIN_EMAILS: ALLOWLIST, PLATFORM_ADMIN_MFA_REQUIRED: 'false' });
      await expect(g.canActivate(contextFor({ ...tenantOwner, email: 'ops@platform.test' }))).resolves.toBe(true);
      expect(record).not.toHaveBeenCalled();
    });
  });
});

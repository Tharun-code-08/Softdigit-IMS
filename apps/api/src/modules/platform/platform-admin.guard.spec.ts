import { ForbiddenException, type ExecutionContext } from '@nestjs/common';
import { RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PlatformAdminGuard } from './platform-admin.guard';

const ALLOWLIST = 'root@platform.test, ops@platform.test';

function contextFor(user: Partial<RequestUser> | undefined): ExecutionContext {
  return { switchToHttp: () => ({ getRequest: () => ({ user }) }) } as unknown as ExecutionContext;
}

function guard(...args: [allowlist?: string | undefined]): PlatformAdminGuard {
  // Distinguish "no argument" (use the default list) from an explicit undefined (unset).
  const allowlist = args.length === 0 ? ALLOWLIST : args[0];
  return new PlatformAdminGuard({ get: jest.fn((key: string) => (key === 'PLATFORM_ADMIN_EMAILS' ? allowlist : undefined)) } as any);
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
});

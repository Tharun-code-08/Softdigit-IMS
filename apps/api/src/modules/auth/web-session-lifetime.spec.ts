import { ConfigService } from '@nestjs/config';
import { UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { membershipOfLoadedUser } from './testing/membership-mock';
import { MAX_COOKIE_AGE_MS, sessionCookieMaxAgeMs, webSessionTtlMs } from '../../common/auth/session-cookie';

jest.mock('bcrypt');

const DAY = 24 * 3600_000;

function userRow() {
  return {
    id: 'u1', name: 'Person', email: 'person@example.com', avatarUrl: null, isActive: true, onboardingRequired: false,
    mfaEnabled: true, onboardingStage: 'DONE', securityReturnStage: null, passwordChangedAt: null, shopId: 'shop-1',
    role: { name: 'SALES', permissions: ['*'] },
    shop: { id: 'shop-1', shopNumber: 'HQ', shopName: 'HQ', isActive: true, companyId: 'c1' },
  };
}

function setup(env: Record<string, string> = {}, settings: { key: string; value: string }[] = []) {
  const config = new ConfigService({
    JWT_SECRET: 'jwt-secret-12345678901234567890123456789012',
    REFRESH_SECRET: 'refresh-secret-12345678901234567890123456789012',
    MFA_REQUIRED_ROLES: '',
    ...env,
  });
  const row = userRow();
  const prisma = {
    userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
    shop: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue(row), update: jest.fn() },
    session: {
      create: jest.fn().mockResolvedValue({ id: 's1' }),
      findUnique: jest.fn(),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      update: jest.fn(),
    },
    companySetting: { findMany: jest.fn().mockResolvedValue(settings) },
    // Release 4: refresh and switch check the company is not suspended.
    company: { findUnique: jest.fn().mockResolvedValue({ suspendedAt: null, isActive: true }) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ user: { update: jest.fn() } })),
  };
  Object.assign(prisma, { companyMembership: membershipOfLoadedUser(prisma) });
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed'), verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' }) };
  (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
  (bcrypt.compare as jest.Mock).mockResolvedValue(true);
  const service = new AuthService(prisma as never, jwt as never, config, {} as never, { log: jest.fn() } as never);
  return { service, prisma, jwt };
}

/** A browser session signed in `ageDays` ago and last seen `idleHours` ago. */
function storedSession(ageDays: number, idleHours: number) {
  const now = Date.now();
  return {
    id: 's1', userId: 'u1', refreshHash: 'old-hash', revokedAt: null, client: null, deviceId: null, authMethod: 'password',
    activeCompanyId: 'c1', ip: null, userAgent: null,
    createdAt: new Date(now - ageDays * DAY), lastSeenAt: new Date(now - idleHours * 3600_000),
    // Created with the old 7-day rule: it would have ended tomorrow.
    expiresAt: new Date(now + DAY),
  };
}

describe('browser sessions last until logout', () => {
  it('defaults to a 400-day lifetime, capped at what browsers keep for cookies', () => {
    expect(webSessionTtlMs(undefined)).toBe(400 * DAY);
    expect(webSessionTtlMs('nonsense')).toBe(400 * DAY);
    expect(webSessionTtlMs('30d')).toBe(30 * DAY);
    expect(sessionCookieMaxAgeMs('30d')).toBe(30 * DAY);
    expect(sessionCookieMaxAgeMs('1000d')).toBe(MAX_COOKIE_AGE_MS);
  });

  it('a new session ends 400 days from sign-in by default', async () => {
    const { service, prisma, jwt } = setup();
    const before = Date.now();
    await service.issueSessionForUser('u1');
    const { expiresAt } = prisma.session.create.mock.calls[0][0].data;
    expect(expiresAt.getTime()).toBeGreaterThanOrEqual(before + 400 * DAY);
    expect(jwt.signAsync).toHaveBeenCalledWith(expect.objectContaining({ sid: 's1' }), expect.objectContaining({ expiresIn: 400 * 24 * 3600 }));
  });

  it('every refresh moves the end date forward, so a daily user is never signed out', async () => {
    const { service, prisma } = setup();
    prisma.session.findUnique.mockResolvedValue(storedSession(6, 1));
    const before = Date.now();
    await service.refreshFromToken('refresh-token', {});
    const { data } = prisma.session.updateMany.mock.calls[0][0];
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 400 * DAY);
  });

  it('follows JWT_REFRESH_EXPIRES when it is set', async () => {
    const { service, prisma } = setup({ JWT_REFRESH_EXPIRES: '30d' });
    prisma.session.findUnique.mockResolvedValue(storedSession(6, 1));
    const before = Date.now();
    await service.refreshFromToken('refresh-token', {});
    const { data } = prisma.session.updateMany.mock.calls[0][0];
    expect(data.expiresAt.getTime()).toBeGreaterThanOrEqual(before + 30 * DAY);
    expect(data.expiresAt.getTime()).toBeLessThan(before + 31 * DAY);
  });

  it('a night away (or a week) no longer signs people out by default', async () => {
    const { service, prisma } = setup();
    prisma.session.findUnique.mockResolvedValue(storedSession(20, 24 * 7));
    await expect(service.refreshFromToken('refresh-token', {})).resolves.toMatchObject({ accessToken: 'signed' });
    expect(prisma.session.update).not.toHaveBeenCalled();
  });

  it('an idle limit set by a company admin still applies', async () => {
    const { service, prisma } = setup({}, [{ key: 'security.idleTimeoutHours', value: '12' }]);
    prisma.session.findUnique.mockResolvedValue(storedSession(2, 13));
    await expect(service.refreshFromToken('refresh-token', {})).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.session.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { revokedAt: expect.any(Date) } });
  });
});

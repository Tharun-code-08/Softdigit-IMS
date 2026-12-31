import { ConflictException, UnauthorizedException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import * as bcrypt from 'bcrypt';
import type { SessionClient } from '../../common/auth/app-session';
import { AuthService } from './auth.service';
import { membershipOfLoadedUser } from './testing/membership-mock';

jest.mock('bcrypt');

const DAY = 24 * 3600_000;

/** A sign-in whose renewal is always overtaken. The rules on a real database are in test/hr-app-phones.e2e-spec.ts. */
function overtaken(client: SessionClient | null) {
  const config = new ConfigService({ JWT_SECRET: 'j'.repeat(32), REFRESH_SECRET: 'r'.repeat(32), MFA_REQUIRED_ROLES: '' });
  const deviceId = client ? 'device-1' : null;
  const session = {
    id: 's1', userId: 'u1', refreshHash: 'hash', previousRefreshHash: null, refreshReplacedAt: null, revokedAt: null, client, deviceId, authMethod: 'phone',
    activeCompanyId: 'c1', ip: null, userAgent: null, createdAt: new Date(), lastSeenAt: new Date(), expiresAt: new Date(Date.now() + DAY),
  };
  const prisma = {
    user: {
      findUnique: jest.fn().mockResolvedValue({
        id: 'u1', name: 'Person', email: 'person@example.com', isActive: true, onboardingRequired: false, mfaEnabled: true, onboardingStage: 'DONE', securityReturnStage: null,
        passwordChangedAt: null, shopId: 'shop-1', role: { name: 'STAFF', permissions: [] }, shop: { id: 'shop-1', companyId: 'c1' },
      }),
      update: jest.fn(),
    },
    session: { findUnique: jest.fn().mockResolvedValue(session), updateMany: jest.fn().mockResolvedValue({ count: 0 }), update: jest.fn() },
    userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
    shop: { findMany: jest.fn().mockResolvedValue([]) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    companySetting: { findMany: jest.fn().mockResolvedValue([]) },
    company: { findUnique: jest.fn().mockResolvedValue({ suspendedAt: null, isActive: true }) },
  };
  Object.assign(prisma, { companyMembership: membershipOfLoadedUser(prisma) });
  const jwt = { signAsync: jest.fn(), verifyAsync: jest.fn().mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' }) };
  (bcrypt.hash as jest.Mock).mockResolvedValue('new-hash');
  (bcrypt.compare as jest.Mock).mockResolvedValue(true);
  const service = new AuthService(prisma as never, jwt as never, config, {} as never, { log: jest.fn() } as never);
  return { prisma, renew: () => service.refreshFromToken('token', client ? { client, deviceId } : {}) };
}

describe('a renewal that another one overtakes', () => {
  it.each(['hr-app', 'mobile-app'] as const)('starts again in a phone app, and never ends the sign-in (%s)', async (client) => {
    const { prisma, renew } = overtaken(client);
    await expect(renew()).rejects.toBeInstanceOf(ConflictException);
    expect(prisma.session.updateMany).toHaveBeenCalledTimes(5);
    for (const [{ data }] of prisma.session.updateMany.mock.calls) expect(data.revokedAt).toBeUndefined();
    expect(prisma.session.update).not.toHaveBeenCalled();
  });

  it('ends the sign-in on the website and the desktop app, as before', async () => {
    const { prisma, renew } = overtaken(null);
    await expect(renew()).rejects.toThrow(new UnauthorizedException('Refresh token already used'));
    expect(prisma.session.updateMany).toHaveBeenCalledTimes(1);
    expect(Object.keys(prisma.session.updateMany.mock.calls[0][0].data)).not.toContain('previousRefreshHash');
    expect(prisma.session.update).toHaveBeenCalledWith({ where: { id: 's1' }, data: { revokedAt: expect.any(Date) } });
  });
});

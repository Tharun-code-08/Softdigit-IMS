import { ConfigService } from '@nestjs/config';
import { OnboardingStage } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';
import { JwtStrategy } from './strategies/jwt.strategy';

jest.mock('bcrypt');

const config = new ConfigService({
  JWT_SECRET: 'jwt-secret-12345678901234567890123456789012',
  REFRESH_SECRET: 'refresh-secret-12345678901234567890123456789012',
  JWT_REFRESH_EXPIRES: '7d',
});

function userRow(role: string, mfaEnabled: boolean, onboardingStage: OnboardingStage = OnboardingStage.DONE) {
  return {
    id: 'u1',
    name: 'Person',
    email: 'person@example.com',
    avatarUrl: null,
    isActive: true,
    onboardingRequired: false,
    mfaEnabled,
    onboardingStage,
    securityReturnStage: null,
    passwordChangedAt: null,
    shopId: 'shop-1',
    role: { name: role, permissions: ['*'] },
    shop: { id: 'shop-1', shopNumber: 'HQ', shopName: 'HQ', isActive: true, companyId: 'c1' },
  };
}

function setup(row: ReturnType<typeof userRow>) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(row), update: jest.fn() },
    session: { create: jest.fn().mockResolvedValue({ id: 's1' }) },
    companySetting: { findMany: jest.fn().mockResolvedValue([]) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ user: { update: jest.fn() } })),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed') };
  const audit = { log: jest.fn() };
  (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
  const service = new AuthService(prisma as never, jwt as never, config, {} as never, audit as never);
  return { service, prisma };
}

describe('owner/admin MFA requirement at sign-in', () => {
  const previous = process.env.MFA_REQUIRED_ROLES;
  beforeEach(() => { delete process.env.MFA_REQUIRED_ROLES; });
  afterAll(() => {
    if (previous === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = previous;
  });

  it.each(['OWNER', 'ADMIN'])('holds an %s without MFA at SECURITY, remembering DONE, and still issues the session', async (role) => {
    const { service, prisma } = setup(userRow(role, false));
    const result = await service.issueSessionForUser('u1');
    expect(prisma.user.update).toHaveBeenCalledWith({
      where: { id: 'u1' },
      data: { onboardingStage: OnboardingStage.SECURITY, securityReturnStage: OnboardingStage.DONE },
    });
    expect(result.accessToken).toBe('signed');
    expect(result.user.onboardingStage).toBe(OnboardingStage.SECURITY);
  });

  it.each([
    ['an enrolled owner', userRow('OWNER', true)],
    ['staff without MFA', userRow('WAREHOUSE_STAFF', false)],
    ['a sales user without MFA', userRow('SALES', false)],
  ])('changes nothing for %s', async (_label, row) => {
    const { service, prisma } = setup(row);
    const result = await service.issueSessionForUser('u1');
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(result.user.onboardingStage).toBe(OnboardingStage.DONE);
  });

  it('does not overwrite the return stage of a user already at SECURITY', async () => {
    const { service, prisma } = setup(userRow('OWNER', false, OnboardingStage.SECURITY));
    await service.issueSessionForUser('u1');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('is off when MFA_REQUIRED_ROLES is empty', async () => {
    process.env.MFA_REQUIRED_ROLES = '';
    const { service, prisma } = setup(userRow('OWNER', false));
    await service.issueSessionForUser('u1');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('puts the current database stage on the request user, so a stage change applies on the next request', async () => {
    const row = userRow('OWNER', false, OnboardingStage.SECURITY);
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue(row) },
      shop: { findMany: jest.fn().mockResolvedValue([{ id: 'shop-1' }]) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    };
    const strategy = new JwtStrategy(prisma as never, config);
    expect((await strategy.validate({ sub: 'u1' })).onboardingStage).toBe(OnboardingStage.SECURITY);
    prisma.user.findUnique.mockResolvedValue({ ...row, onboardingStage: OnboardingStage.DONE, mfaEnabled: true });
    expect((await strategy.validate({ sub: 'u1' })).onboardingStage).toBe(OnboardingStage.DONE);
  });
});

import { ConfigService } from '@nestjs/config';
import { OnboardingStage } from '@prisma/client';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

// The access token is signed after the session row exists (it carries the session id); the refresh token is the call
// with a refreshId.
const accessClaims = (sign: jest.Mock) => sign.mock.calls.map((c) => c[0]).find((p) => !('refreshId' in p));
import { JwtStrategy } from './strategies/jwt.strategy';
import { membershipOfLoadedUser } from './testing/membership-mock';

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
  // The session user lists the shops the person may act in (B6.1b).
  userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
  shop: { findMany: jest.fn().mockResolvedValue([]) },
    user: { findUnique: jest.fn().mockResolvedValue(row), update: jest.fn() },
    session: { create: jest.fn().mockResolvedValue({ id: 's1' }) },
    companySetting: { findMany: jest.fn().mockResolvedValue([]) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ user: { update: jest.fn() } })),
  };
  Object.assign(prisma, { companyMembership: membershipOfLoadedUser(prisma) });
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
    // Typed loosely: the mock refers to itself.
    const prisma: any = {
  // The session user lists the shops the person may act in (B6.1b).
  userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUnique: jest.fn().mockResolvedValue(row) },
      shop: { findMany: jest.fn().mockResolvedValue([{ id: 'shop-1' }]) },
      // Each person is an ACTIVE member of their shop's company, with the same role.
      companyMembership: { findUnique: jest.fn(async () => { const u = await prisma.user.findUnique.mock.results.at(-1)?.value; return u ? { status: 'ACTIVE', defaultShopId: u.shopId, role: u.role } : null; }), findFirst: jest.fn(async () => { const u = await prisma.user.findUnique.mock.results.at(-1)?.value; return u?.shop?.companyId ? { companyId: u.shop.companyId } : null; }) },
      systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
      session: { findUnique: jest.fn().mockResolvedValue({ userId: 'u1', revokedAt: null, expiresAt: null }) },
    };
    const strategy = new JwtStrategy(prisma as never, config);
    expect((await strategy.validate({ headers: {} }, { sub: 'u1', sid: 's1' })).onboardingStage).toBe(OnboardingStage.SECURITY);
    prisma.user.findUnique.mockResolvedValue({ ...row, onboardingStage: OnboardingStage.DONE, mfaEnabled: true });
    expect((await strategy.validate({ headers: {} }, { sub: 'u1', sid: 's1' })).onboardingStage).toBe(OnboardingStage.DONE);
  });
});

describe('Google sign-in sessions', () => {
  const previous = process.env.MFA_REQUIRED_ROLES;
  beforeEach(() => { delete process.env.MFA_REQUIRED_ROLES; });
  afterAll(() => {
    if (previous === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = previous;
  });

  it('does not hold an owner without MFA at SECURITY, and records the method on the session', async () => {
    const { service, prisma } = setup(userRow('OWNER', false));
    const result = await service.issueSessionForUser('u1', { method: 'google' });
    expect(prisma.user.update).not.toHaveBeenCalled();
    expect(result.user.onboardingStage).toBe(OnboardingStage.DONE);
    expect(prisma.session.create).toHaveBeenCalledWith({ data: expect.objectContaining({ authMethod: 'google' }) });
  });

  it('password sessions are recorded as password', async () => {
    const { service, prisma } = setup(userRow('SALES', false));
    await service.issueSessionForUser('u1');
    expect(prisma.session.create).toHaveBeenCalledWith({ data: expect.objectContaining({ authMethod: 'password' }) });
  });

  it.each([OnboardingStage.PROFILE, OnboardingStage.PLAN])('opens a session for a new sign-up at %s that has no workspace yet', async (stage) => {
    const row = { ...userRow('OWNER', false, stage), shopId: null, shop: null };
    const { service } = setup(row as never);
    const result = await service.issueSessionForUser('u1', { method: 'google' });
    expect(result.user.companyId).toBeNull();
    expect(result.user.onboardingStage).toBe(stage);
  });

  it('still refuses a finished account without a workspace', async () => {
    const row = { ...userRow('SALES', false), shopId: null, shop: null };
    const { service } = setup(row as never);
    await expect(service.issueSessionForUser('u1')).rejects.toThrow('not a member of any workspace');
  });

  it.each([['google', 0], ['password', 1]] as const)('refresh of a %s session applies the same rule', async (authMethod, updates) => {
    const { service, prisma } = setup(userRow('OWNER', false));
    const jwt = (service as unknown as { jwt: { verifyAsync: jest.Mock; signAsync: jest.Mock } }).jwt;
    jwt.verifyAsync = jest.fn().mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' });
    (bcrypt.compare as jest.Mock).mockResolvedValue(true);
    Object.assign(prisma.session, {
      findUnique: jest.fn().mockResolvedValue({ id: 's1', userId: 'u1', revokedAt: null, expiresAt: null, refreshHash: 'h', lastSeenAt: new Date(), authMethod }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
    });
    await service.refreshFromToken('token');
    expect(prisma.user.update).toHaveBeenCalledTimes(updates);
  });
});

describe('account security prompts', () => {
  const previous = process.env.MFA_REQUIRED_ROLES;
  afterAll(() => {
    if (previous === undefined) delete process.env.MFA_REQUIRED_ROLES;
    else process.env.MFA_REQUIRED_ROLES = previous;
  });
  function service(role: string, mfaEnabled: boolean, google: { verifiedEmail: string } | null) {
    const prisma = {
  // The session user lists the shops the person may act in (B6.1b).
  userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
  shop: { findMany: jest.fn().mockResolvedValue([]) },
      user: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'u1', mfaEnabled, phoneE164: role === 'OWNER' ? '+919876543210' : null }) },
      oAuthAccount: { findUnique: jest.fn().mockResolvedValue(google) },
    };
    return { auth: new AuthService(prisma as never, {} as never, config, {} as never, {} as never), role };
  }

  it('recommends 2FA to owners even where enforcement is turned off, and reports Google', async () => {
    process.env.MFA_REQUIRED_ROLES = '';
    const { auth, role } = service('OWNER', false, { verifiedEmail: 'o@example.com' });
    await expect(auth.accountSecurity('u1', role))
      .resolves.toEqual({ mfaEnabled: false, mfaRecommended: true, mfaRequired: false, googleConnected: true, googleEmail: 'o@example.com', phone: '+91••••••3210' });
  });

  it('does not nag staff roles, and reports no Google account', async () => {
    const { auth, role } = service('SALES', false, null);
    await expect(auth.accountSecurity('u1', role))
      .resolves.toEqual({ mfaEnabled: false, mfaRecommended: false, mfaRequired: false, googleConnected: false, googleEmail: null, phone: null });
  });

  it('says when the role must keep two-step on (the phone then hides "Turn off")', async () => {
    process.env.MFA_REQUIRED_ROLES = 'OWNER';
    const { auth, role } = service('OWNER', true, null);
    await expect(auth.accountSecurity('u1', role)).resolves.toMatchObject({ mfaEnabled: true, mfaRequired: true });
    process.env.MFA_REQUIRED_ROLES = '';
  });
});

describe('active company on sign-in (multi-workspace 4a)', () => {
  it('stamps the last-used company on the session and as cid in the access token', async () => {
    const { service, prisma } = setup(userRow('SALES', false));
    await service.issueSessionForUser('u1');
    expect(prisma.session.create).toHaveBeenCalledWith({ data: expect.objectContaining({ activeCompanyId: 'c1' }) });
    const jwt = (service as unknown as { jwt: { signAsync: jest.Mock } }).jwt;
    expect(accessClaims(jwt.signAsync)).toEqual(expect.objectContaining({ sub: 'u1', cid: 'c1', sid: 's1' }));
  });

  it('a person with no workspace yet gets no cid', async () => {
    const { service, prisma } = setup({ ...userRow('OWNER', false, OnboardingStage.PROFILE), shopId: null, shop: null } as never);
    await service.issueSessionForUser('u1', { method: 'google' });
    expect(prisma.session.create).toHaveBeenCalledWith({ data: expect.objectContaining({ activeCompanyId: null }) });
    const jwt = (service as unknown as { jwt: { signAsync: jest.Mock } }).jwt;
    expect(accessClaims(jwt.signAsync)).not.toHaveProperty('cid');
  });
});

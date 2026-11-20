import { ConfigService } from '@nestjs/config';
import { ForbiddenException, UnauthorizedException } from '@nestjs/common';
import * as bcrypt from 'bcrypt';
import { AuthService } from './auth.service';

jest.mock('bcrypt');

const config = new ConfigService({
  JWT_SECRET: 'jwt-secret-12345678901234567890123456789012',
  REFRESH_SECRET: 'refresh-secret-12345678901234567890123456789012',
  JWT_REFRESH_EXPIRES: '7d',
  MFA_REQUIRED_ROLES: '',
});

const shopA = { id: 'shop-a', shopNumber: 'A', shopName: 'A HQ', isActive: true, companyId: 'A' };
const shopB = { id: 'shop-b', shopNumber: 'B', shopName: 'B HQ', isActive: true, companyId: 'B' };
const roleSales = { name: 'SALES', permissions: ['sales:read'] };
const roleAdmin = { name: 'ADMIN', permissions: ['*'] };

function person(shop: typeof shopA | null) {
  return { id: 'u1', name: 'P', email: 'p@example.com', avatarUrl: null, isActive: true, onboardingRequired: false, mfaEnabled: false, onboardingStage: 'DONE', securityReturnStage: null, passwordChangedAt: null, shopId: shop?.id ?? null, role: roleAdmin, shop };
}

function setup(opts: { user: ReturnType<typeof person>; memberships: Array<{ companyId: string; status: string; roleId: string; defaultShopId: string; joinedAt: Date }> }) {
  let row = opts.user;
  const prisma = {
    user: {
      findUnique: jest.fn(async () => row),
      findUniqueOrThrow: jest.fn(async () => row),
      update: jest.fn(async ({ data }: { data: { shopId?: string; roleId?: string } }) => {
        if (data.shopId) row = { ...row, shopId: data.shopId, shop: data.shopId === shopB.id ? shopB : shopA };
        return row;
      }),
    },
    companyMembership: {
      findMany: jest.fn(async ({ where }: { where: { status?: string } }) => opts.memberships.filter((m) => !where.status || m.status === where.status).map((m) => ({ ...m, company: { companyName: `Co ${m.companyId}` }, role: { name: m.companyId === 'B' ? 'SALES' : 'ADMIN' } }))),
      findUnique: jest.fn(async ({ where }: { where: { userId_companyId: { companyId: string } } }) => {
        const m = opts.memberships.find((x) => x.companyId === where.userId_companyId.companyId);
        return m ? { ...m, role: m.companyId === 'B' ? roleSales : roleAdmin, defaultShop: m.companyId === 'B' ? shopB : shopA } : null;
      }),
    },
    session: {
      create: jest.fn().mockResolvedValue({ id: 's1' }),
      updateMany: jest.fn().mockResolvedValue({ count: 1 }),
      findUnique: jest.fn(),
    },
    company: { findFirst: jest.fn(async ({ where }: { where: { companyCode: { equals: string } } }) => ({ ACO: { id: 'A' }, BCO: { id: 'B' } } as Record<string, { id: string }>)[where.companyCode.equals.toUpperCase()] ?? null) },
    companySetting: { findMany: jest.fn().mockResolvedValue([]) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
    $transaction: jest.fn(async (work: (tx: unknown) => unknown) => work({ user: { update: jest.fn() } })),
  };
  const jwt = { signAsync: jest.fn().mockResolvedValue('signed'), verifyAsync: jest.fn() };
  const audit = { log: jest.fn() };
  (bcrypt.hash as jest.Mock).mockResolvedValue('hash');
  const service = new AuthService(prisma as never, jwt as never, config, {} as never, audit as never);
  return { service, prisma, jwt, audit };
}

const member = (companyId: string, status = 'ACTIVE', joined = 0) => ({ companyId, status, roleId: `role-${companyId}`, defaultShopId: companyId === 'B' ? shopB.id : shopA.id, joinedAt: new Date(joined) });

describe('Sign-in opens a workspace the person still belongs to', () => {
  it('opens the last-used company while they are an active member there, listing every workspace', async () => {
    const { service, jwt } = setup({ user: person(shopA), memberships: [member('A'), member('B', 'ACTIVE', 10)] });
    const result = await service.issueSessionForUser('u1');
    expect(jwt.signAsync.mock.calls[0][0]).toEqual(expect.objectContaining({ cid: 'A' }));
    expect(result.user).toMatchObject({ companyId: 'A', role: 'ADMIN', workspaces: [{ companyId: 'A', active: true }, { companyId: 'B', active: false }] });
  });

  it('removed from the last-used company: opens the earliest remaining one and makes it last-used', async () => {
    const { service, prisma, jwt } = setup({ user: person(shopA), memberships: [member('A', 'REMOVED'), member('B', 'ACTIVE', 10)] });
    const result = await service.issueSessionForUser('u1');
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { shopId: shopB.id, roleId: 'role-B' } });
    expect(jwt.signAsync.mock.calls[0][0]).toEqual(expect.objectContaining({ cid: 'B' }));
    expect(result.user).toMatchObject({ companyId: 'B', role: 'SALES', shopId: shopB.id, workspaces: [{ companyId: 'B', active: true }] });
  });

  it('a member of no workspace any more is told so, with no session', async () => {
    const { service, prisma } = setup({ user: person(shopA), memberships: [member('A', 'REMOVED')] });
    await expect(service.issueSessionForUser('u1')).rejects.toBeInstanceOf(ForbiddenException);
    await expect(service.issueSessionForUser('u1')).rejects.toThrow('not a member of any workspace');
    expect(prisma.session.create).not.toHaveBeenCalled();
  });
});

describe('Switching workspace', () => {
  const actor = { id: 'u1', companyId: 'A' };

  it('moves the session to a company the person belongs to, audits both sides, and rotates the tokens', async () => {
    const { service, prisma, jwt, audit } = setup({ user: person(shopA), memberships: [member('A'), member('B')] });
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' });
    const rotate = jest.spyOn(service, 'refreshFromToken').mockResolvedValue({ accessToken: 'new' } as never);
    await expect(service.switchWorkspace('refresh-token', actor, 'B')).resolves.toEqual({ accessToken: 'new' });
    expect(prisma.session.updateMany).toHaveBeenCalledWith({ where: { id: 's1', userId: 'u1', revokedAt: null }, data: { activeCompanyId: 'B' } });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { shopId: shopB.id, roleId: 'role-B' } });
    expect(audit.log.mock.calls.map((c) => c[0].companyId)).toEqual(['A', 'B']);
    expect(rotate).toHaveBeenCalledWith('refresh-token', {});
  });

  it.each(['REMOVED', 'SUSPENDED'])('refuses a company where the membership is %s', async (status) => {
    const { service, prisma, jwt } = setup({ user: person(shopA), memberships: [member('A'), member('B', status)] });
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' });
    await expect(service.switchWorkspace('refresh-token', actor, 'B')).rejects.toBeInstanceOf(ForbiddenException);
    expect(prisma.session.updateMany).not.toHaveBeenCalled();
  });

  it('refuses a company the person never belonged to', async () => {
    const { service, jwt } = setup({ user: person(shopA), memberships: [member('A')] });
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' });
    await expect(service.switchWorkspace('refresh-token', actor, 'C')).rejects.toThrow('not a member of that workspace');
  });

  it('refuses someone else’s session and a missing or revoked one', async () => {
    const { service, prisma, jwt } = setup({ user: person(shopA), memberships: [member('A'), member('B')] });
    jwt.verifyAsync.mockResolvedValue({ sub: 'someone-else', sid: 's1', refreshId: 'r' });
    await expect(service.switchWorkspace('refresh-token', actor, 'B')).rejects.toBeInstanceOf(UnauthorizedException);
    jwt.verifyAsync.mockResolvedValue({ sub: 'u1', sid: 's1', refreshId: 'r' });
    prisma.session.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.switchWorkspace('refresh-token', actor, 'B')).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(service.switchWorkspace(undefined, actor, 'B')).rejects.toThrow('Missing refresh token');
  });
});

describe("The apps' company code chooses the workspace (multi-workspace 4e)", () => {
  const both = [
    { companyId: 'A', status: 'ACTIVE', roleId: 'role-admin', defaultShopId: 'shop-a', joinedAt: new Date(1) },
    { companyId: 'B', status: 'ACTIVE', roleId: 'role-sales', defaultShopId: 'shop-b', joinedAt: new Date(2) },
  ];
  beforeEach(() => (bcrypt.compare as jest.Mock).mockResolvedValue(true));

  it("B's code (any case) makes B the last-used workspace, so the session opens B", async () => {
    const { service, prisma } = setup({ user: { ...person(shopA), failedLoginCount: 0, lockedUntil: null, passwordHash: 'h' } as never, memberships: both });
    const user = await service.validateCredentials({ email: 'p@example.com', password: 'Long-enough-1', companyCode: 'bco' });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { shopId: 'shop-b', roleId: 'role-sales' } });
    expect(user.shop?.companyId).toBe('B');
  });

  it('the code of the current workspace changes nothing', async () => {
    const { service, prisma } = setup({ user: { ...person(shopA), failedLoginCount: 0, lockedUntil: null, passwordHash: 'h' } as never, memberships: both });
    await service.validateCredentials({ email: 'p@example.com', password: 'Long-enough-1', companyCode: 'ACO' });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });

  it('an unknown code, or one where the person is suspended, gets the generic refusal', async () => {
    const make = () => setup({ user: { ...person(shopA), failedLoginCount: 0, lockedUntil: null, passwordHash: 'h' } as never, memberships: [both[0], { ...both[1], status: 'SUSPENDED' }] });
    await expect(make().service.validateCredentials({ email: 'p@example.com', password: 'Long-enough-1', companyCode: 'NOPE' })).rejects.toThrow('Invalid credentials or account temporarily locked');
    await expect(make().service.validateCredentials({ email: 'p@example.com', password: 'Long-enough-1', companyCode: 'BCO' })).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('a wrong password is refused before the code is even looked at', async () => {
    (bcrypt.compare as jest.Mock).mockResolvedValue(false);
    const { service, prisma } = setup({ user: { ...person(shopA), failedLoginCount: 0, lockedUntil: null, passwordHash: 'h' } as never, memberships: both });
    (prisma as any).$transaction = jest.fn(async (work: (tx: unknown) => unknown) => work({ user: { update: jest.fn().mockResolvedValue({ failedLoginCount: 1 }) } }));
    await expect(service.validateCredentials({ email: 'p@example.com', password: 'Wrong-pass-12', companyCode: 'BCO' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.company.findFirst).not.toHaveBeenCalled();
  });
});

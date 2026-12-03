import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

describe('JwtStrategy', () => {
  function makeStrategy() {
    const prisma = {
      user: { findUnique: jest.fn() },
      shop: { findMany: jest.fn() },
      session: { findUnique: jest.fn().mockResolvedValue({ userId: 'user-1', revokedAt: null, expiresAt: null }) },
      // Each person is an ACTIVE member of their shop's company, with the same role.
      companyMembership: { findUnique: jest.fn(async () => { const u = await prisma.user.findUnique.mock.results.at(-1)?.value; return u ? { status: 'ACTIVE', defaultShopId: u.shopId, role: u.role } : null; }), findFirst: jest.fn(async () => { const u = await prisma.user.findUnique.mock.results.at(-1)?.value; return u?.shop?.companyId ? { companyId: u.shop.companyId } : null; }) },
    } as any;
    const config = {
      getOrThrow: jest.fn(() => 'test-secret'),
    } as any;
    const strategy = new JwtStrategy(prisma, config);
    return { strategy, prisma };
  }

  it('rejects access tokens issued before the current password version', async () => {
    const { strategy, prisma } = makeStrategy();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      isActive: true,
      shopId: null,
      passwordChangedAt: new Date('2026-05-25T10:00:00.000Z'),
      role: {
        name: 'ADMIN',
        permissions: [],
      },
      shop: null,
    });

    await expect(
      strategy.validate({ headers: {} }, {
        sub: 'user-1',
        sid: 'sess-1',
        pwd: '2026-05-25T09:59:59.000Z',
      }),
    ).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('accepts access tokens whose password version matches the user record', async () => {
    const { strategy, prisma } = makeStrategy();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'user@example.com',
      isActive: true,
      shopId: 'shop-1',
      passwordChangedAt: null,
      role: {
        name: 'ADMIN',
        permissions: ['user:manage'],
      },
      shop: null,
    });

    await expect(strategy.validate({ headers: {} }, { sub: 'user-1', sid: 'sess-1' })).resolves.toMatchObject({
      id: 'user-1',
      email: 'user@example.com',
      role: 'ADMIN',
      permissions: ['user:manage'],
    });
  });

  it('includes the assigned shop in tenantShopIds even when it is inactive', async () => {
    const { strategy, prisma } = makeStrategy();
    prisma.user.findUnique.mockResolvedValue({
      id: 'user-1',
      email: 'owner@example.com',
      isActive: true,
      shopId: 'shop-legacy',
      passwordChangedAt: null,
      role: {
        name: 'OWNER',
        permissions: [],
      },
      shop: { companyId: 'co-1' },
    });
    prisma.shop.findMany.mockResolvedValue([{ id: 'shop-active' }]);

    await expect(strategy.validate({ headers: {} }, { sub: 'user-1', sid: 'sess-1' })).resolves.toMatchObject({
      companyId: 'co-1',
      tenantShopIds: ['shop-active', 'shop-legacy'],
    });
  });
});

// ASVS V7.4.1: an access token stops working as soon as its session ends (logout, admin revoke, password change),
// not when the token's own 15 minutes run out.
describe('JwtStrategy session binding', () => {
  function setup(session: unknown) {
    const prisma = {
      user: { findUnique: jest.fn().mockResolvedValue({ id: 'user-1', email: 'u@example.com', isActive: true, shopId: null, passwordChangedAt: null, role: { name: 'ADMIN', permissions: [] }, shop: null }) },
      shop: { findMany: jest.fn().mockResolvedValue([]) },
      companyMembership: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null) },
      session: { findUnique: jest.fn().mockResolvedValue(session) },
    } as any;
    const strategy = new JwtStrategy(prisma, { getOrThrow: jest.fn(() => 'test-secret') } as any);
    return { strategy, prisma };
  }
  const live = { userId: 'user-1', revokedAt: null, expiresAt: null };

  it('rejects a token without a session id, without looking anything up', async () => {
    const { strategy, prisma } = setup(live);
    await expect(strategy.validate({ headers: {} }, { sub: 'user-1' })).rejects.toBeInstanceOf(UnauthorizedException);
    await expect(strategy.validate({ headers: {} }, { sub: 'user-1', sid: '' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.session.findUnique).not.toHaveBeenCalled();
  });

  it.each([
    ['the session does not exist', null],
    ['the session was revoked (logout)', { ...live, revokedAt: new Date() }],
    ['the session has expired', { ...live, expiresAt: new Date(Date.now() - 1000) }],
    ['the session belongs to someone else', { ...live, userId: 'user-2' }],
  ])('rejects the token when %s', async (_label, session) => {
    const { strategy, prisma } = setup(session);
    await expect(strategy.validate({ headers: {} }, { sub: 'user-1', sid: 'sess-1' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.session.findUnique).toHaveBeenCalledWith(expect.objectContaining({ where: { id: 'sess-1' } }));
  });

  it('accepts a live session, including an older one with no end date', async () => {
    for (const session of [live, { ...live, expiresAt: new Date(Date.now() + 60_000) }]) {
      const { strategy } = setup(session);
      await expect(strategy.validate({ headers: {} }, { sub: 'user-1', sid: 'sess-1' })).resolves.toMatchObject({ id: 'user-1' });
    }
  });
});

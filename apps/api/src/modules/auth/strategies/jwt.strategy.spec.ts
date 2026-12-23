import { UnauthorizedException } from '@nestjs/common';
import { JwtStrategy } from './jwt.strategy';

const role = { id: 'r1', name: 'ADMIN', permissions: ['user:manage'] };
const row = {
  id: 'user-1', email: 'user@example.com', isActive: true, onboardingRequired: false, onboardingStage: 'DONE',
  passwordChangedAt: null as Date | null, sessionsRevokedAt: null as Date | null, role,
  companyId: 'co-1' as string | null, membership: { status: 'ACTIVE', defaultShopId: 'shop-1', role } as Record<string, unknown> | null,
  shopIds: ['shop-1', 'shop-2'] as string[] | null, shopAccess: null as unknown, roleOverrides: null as unknown,
};

describe('JwtStrategy', () => {
  function makeStrategy(...rows: unknown[]) {
    const prisma = { $queryRaw: jest.fn().mockResolvedValue(rows) };
    const strategy = new JwtStrategy(prisma as never, { getOrThrow: jest.fn(() => 'test-secret') } as never);
    return { validate: (payload: object = {}) => strategy.validate({ headers: {} }, { sub: 'user-1', ...payload }), prisma };
  }

  it('builds the request user from one query, on every request', async () => {
    const { validate, prisma } = makeStrategy(row);
    await expect(validate({ cid: 'co-1' })).resolves.toMatchObject({ id: 'user-1', role: 'ADMIN', companyId: 'co-1', shopId: 'shop-1', tenantShopIds: ['shop-1', 'shop-2'], permissions: ['user:manage'] });
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
    // Nothing is kept: a member removed since is refused at once.
    prisma.$queryRaw.mockResolvedValue([{ ...row, membership: { ...row.membership, status: 'REMOVED' } }]);
    await expect(validate({ cid: 'co-1' })).rejects.toBeInstanceOf(UnauthorizedException);
    expect(prisma.$queryRaw).toHaveBeenCalledTimes(2);
  });

  it.each([
    ['an unknown person', undefined, {}],
    ['a closed account', { isActive: false }, {}],
    ['an unfinished sign-up', { onboardingRequired: true }, {}],
    ['a token from before the password change', { passwordChangedAt: new Date('2026-05-25T10:00:00.000Z') }, { pwd: '2026-05-25T09:59:59.000Z' }],
    ['a token from before the sessions were ended', { sessionsRevokedAt: new Date('2026-05-25T10:00:00.000Z') }, { iat: 1 }],
    ['a company the person is not in', { membership: null }, { cid: 'co-2' }],
  ])('refuses %s', async (_name, change, payload) => {
    const { validate } = makeStrategy(...(change ? [{ ...row, ...change }] : []));
    await expect(validate(payload)).rejects.toBeInstanceOf(UnauthorizedException);
  });

  it('includes the home shop in tenantShopIds even when the shop list lacks it', async () => {
    const { validate } = makeStrategy({ ...row, shopIds: ['shop-active'], membership: { ...row.membership, defaultShopId: 'shop-legacy' } });
    await expect(validate()).resolves.toMatchObject({ companyId: 'co-1', tenantShopIds: ['shop-active', 'shop-legacy'] });
  });

  it('applies the company role permissions and the shop grants from the same row', async () => {
    const sales = { id: 'r2', name: 'SALES', permissions: ['sales:read'] };
    const { validate } = makeStrategy({ ...row, membership: { ...row.membership, role: sales }, roleOverrides: { SALES: ['sales:read', 'stock:read'] }, shopAccess: [{ shopId: 'shop-2', role: null }, { shopId: 'elsewhere', role: null }] });
    await expect(validate()).resolves.toMatchObject({ role: 'SALES', permissions: ['sales:read', 'stock:read'], accessibleShopIds: ['shop-1', 'shop-2'] });
  });
});

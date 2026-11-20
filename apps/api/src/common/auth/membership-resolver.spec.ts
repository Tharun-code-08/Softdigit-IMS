import { resolveRequestUser } from './membership-resolver';

const owner = { id: 'r-owner', name: 'OWNER', permissions: ['*'] };
const sales = { id: 'r-sales', name: 'SALES', permissions: ['sales:read'] };

function setup(membership: unknown, lastUsed: string | null = 'A') {
  const db = {
    companyMembership: {
      findUnique: jest.fn().mockResolvedValue(membership),
      findFirst: jest.fn().mockResolvedValue(lastUsed ? { companyId: lastUsed } : null),
    },
    shop: { findMany: jest.fn().mockResolvedValue([{ id: 'a-hq' }, { id: 'a-2' }]) },
    systemSetting: { findUnique: jest.fn().mockResolvedValue(null) },
  };
  return db;
}
const user = { id: 'u1', email: 'p@example.com', onboardingStage: 'DONE' as const, role: owner as never };

describe('request user from the active membership', () => {
  it('takes role and home shop from the membership in the active company', async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-2', role: sales });
    const resolved = await resolveRequestUser(db as never, user, 'A');
    expect(db.companyMembership.findUnique).toHaveBeenCalledWith({ where: { userId_companyId: { userId: 'u1', companyId: 'A' } }, include: { role: true } });
    expect(resolved).toMatchObject({ companyId: 'A', role: 'SALES', shopId: 'a-2', tenantShopIds: ['a-hq', 'a-2'], permissions: ['sales:read'] });
  });

  it('without an active company in the token, uses the most recently used membership', async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-hq', role: owner });
    await expect(resolveRequestUser(db as never, user)).resolves.toMatchObject({ companyId: 'A', role: 'OWNER', shopId: 'a-hq' });
    expect(db.companyMembership.findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { userId: 'u1', status: 'ACTIVE' } }));
  });

  it('a membership without a home shop has no shop (never the account row)', async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: null, role: owner });
    await expect(resolveRequestUser(db as never, user, 'A')).resolves.toMatchObject({ companyId: 'A', shopId: null, tenantShopIds: ['a-hq', 'a-2'] });
  });

  it.each(['SUSPENDED', 'REMOVED'])('refuses a %s membership', async (status) => {
    const db = setup({ status, defaultShopId: 'a-hq', role: owner });
    await expect(resolveRequestUser(db as never, user, 'A')).resolves.toBeNull();
  });

  it('refuses a company the person does not belong to', async () => {
    const db = setup(null);
    await expect(resolveRequestUser(db as never, user, 'B')).resolves.toBeNull();
    expect(db.shop.findMany).not.toHaveBeenCalled();
  });

  it('refuses the last-used company too when there is no membership row (strict since 4b)', async () => {
    const db = setup(null);
    await expect(resolveRequestUser(db as never, user, 'A')).resolves.toBeNull();
    await expect(resolveRequestUser(db as never, user)).resolves.toBeNull();
  });

  it('a person with no workspace yet resolves with no company, their account role and no shop', async () => {
    const db = setup(null, null);
    const resolved = await resolveRequestUser(db as never, user);
    expect(resolved).toMatchObject({ companyId: null, role: 'OWNER', shopId: null, tenantShopIds: [] });
    expect(db.companyMembership.findUnique).not.toHaveBeenCalled();
  });
});

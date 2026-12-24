import { HR_PERMISSIONS } from './hr-marks';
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
    userShopAccess: { findMany: jest.fn().mockResolvedValue([]) },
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

  // B6.1a: the shops the person may act in.
  it('gives a company-wide role every shop of the company, without reading grants', async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-hq', role: owner });
    const resolved = await resolveRequestUser(db as never, user, 'A');
    expect(resolved?.accessibleShopIds).toEqual(['a-hq', 'a-2']);
    expect(db.userShopAccess.findMany).not.toHaveBeenCalled();
  });

  it("gives a shop-scoped role its home shop and its grants in this company's shops", async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-hq', role: sales });
    db.userShopAccess.findMany.mockResolvedValue([{ shopId: 'a-hq' }, { shopId: 'a-2' }, { shopId: 'b-9' }]);
    const resolved = await resolveRequestUser(db as never, user, 'A');
    expect(db.userShopAccess.findMany).toHaveBeenCalledWith({ where: { userId: 'u1', companyId: 'A' }, select: { shopId: true, role: true } });
    // b-9 is not a shop of company A, so it never counts.
    expect(resolved?.accessibleShopIds).toEqual(['a-hq', 'a-2']);
  });

  it('keeps a shop-scoped role with no grants to its home shop', async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-2', role: sales });
    expect((await resolveRequestUser(db as never, user, 'A'))?.accessibleShopIds).toEqual(['a-2']);
  });

  // B6.1a-2: a role in a granted shop narrows the company role there.
  it('narrows a granted shop by its role-in-shop, and never the home shop', async () => {
    const viewer = { id: 'r-viewer', name: 'VIEWER', permissions: ['sales:read', 'report:view'] };
    const salesPlus = { id: 'r-sales', name: 'SALES', permissions: ['sales:read', 'sales:write'] };
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-hq', role: salesPlus });
    db.userShopAccess.findMany.mockResolvedValue([
      { shopId: 'a-hq', role: viewer },
      { shopId: 'a-2', role: viewer },
    ]);
    const resolved = await resolveRequestUser(db as never, user, 'A');
    expect(db.userShopAccess.findMany).toHaveBeenCalledWith({ where: { userId: 'u1', companyId: 'A' }, select: { shopId: true, role: true } });
    expect(resolved?.permissions).toEqual(['sales:read', 'sales:write']);
    // a-2: what both roles allow; the home shop keeps the company role (no entry).
    expect(resolved?.shopPermissions).toEqual({ 'a-2': ['sales:read'] });
  });

  it('counts the marks of the HR role for the person, also in a shop where their role is narrowed', async () => {
    const viewer = { id: 'r-viewer', name: 'VIEWER', permissions: ['sales:read'] };
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-hq', isHr: true, seesPay: null, role: { id: 'r-sales', name: 'SALES', permissions: ['sales:read', 'sales:write'] } } as never);
    db.userShopAccess.findMany.mockResolvedValue([{ shopId: 'a-2', role: viewer }]);
    const resolved = await resolveRequestUser(db as never, user, 'A');
    expect(resolved).toMatchObject({ isHr: true, permissions: ['sales:read', 'sales:write', ...HR_PERMISSIONS], shopPermissions: { 'a-2': ['sales:read', ...HR_PERMISSIONS] } });
    expect(resolved).not.toHaveProperty('seesPay');
  });

  it('leaves shopPermissions out when no granted shop has a role', async () => {
    const db = setup({ status: 'ACTIVE', defaultShopId: 'a-hq', role: sales });
    db.userShopAccess.findMany.mockResolvedValue([{ shopId: 'a-2', role: null }]);
    const resolved = await resolveRequestUser(db as never, user, 'A');
    expect(resolved?.accessibleShopIds).toEqual(['a-hq', 'a-2']);
    expect(resolved).not.toHaveProperty('shopPermissions');
  });
});

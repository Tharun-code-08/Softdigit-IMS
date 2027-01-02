import { shopTeam } from './shop-team';

type Member = { userId: string; role: string; home: string | null };

describe('who is told about the stock of a shop', () => {
  /** `given`: supervisors who have the shop beside their own. */
  async function team(members: Member[], given: string[] = [], shopId = 'main') {
    const db = {
      companyMembership: { findMany: jest.fn().mockResolvedValue(members.map(({ userId, role, home }) => ({ userId, defaultShopId: home, role: { name: role } }))) },
      userShopAccess: { findMany: jest.fn(async ({ where }: { where: { userId: { in: string[] } } }) => given.filter((id) => where.userId.in.includes(id)).map((userId) => ({ userId }))) },
    };
    return { told: (await shopTeam(db as never, 'co', shopId)).sort(), db };
  }
  const owner = { userId: 'owner', role: 'OWNER', home: 'town' };

  it('asks only for active people of this company', async () => {
    const { db } = await team([owner]);
    expect(db.companyMembership.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'co', status: 'ACTIVE', user: { isActive: true, deletedAt: null } });
    expect(db.userShopAccess.findMany).not.toHaveBeenCalled();
  });

  it('is the owner for every shop, and the manager of that shop', async () => {
    const managers = [{ userId: 'of-main', role: 'INVENTORY_MANAGER', home: 'main' }, { userId: 'of-town', role: 'INVENTORY_MANAGER', home: 'town' }, { userId: 'of-all', role: 'INVENTORY_MANAGER', home: null }];
    expect((await team([owner, ...managers])).told).toEqual(['of-all', 'of-main', 'owner']);
  });

  it('is every manager of a kind for a shop that none of them belongs to', async () => {
    const people = [
      owner,
      { userId: 'stock-town', role: 'INVENTORY_MANAGER', home: 'town' },
      { userId: 'stock-far', role: 'INVENTORY_MANAGER', home: 'far' },
      { userId: 'buyer-main', role: 'PURCHASE_MANAGER', home: 'main' },
      { userId: 'buyer-town', role: 'PURCHASE_MANAGER', home: 'town' },
    ];
    expect((await team(people)).told).toEqual(['buyer-main', 'owner', 'stock-far', 'stock-town']);
  });

  it('is a supervisor only for their own branches', async () => {
    const supervisors = ['main', 'town', 'far'].map((home) => ({ userId: `of-${home}`, role: 'SUPERVISOR', home }));
    const { told, db } = await team([owner, ...supervisors], ['of-far']);
    expect(told).toEqual(['of-far', 'of-main', 'owner']);
    expect(db.userShopAccess.findMany.mock.calls[0][0].where).toMatchObject({ companyId: 'co', shopId: 'main', userId: { in: ['of-town', 'of-far'] } });
    // A branch without a supervisor is not told to the others.
    expect((await team([owner, supervisors[1]])).told).toEqual(['owner']);
  });
});

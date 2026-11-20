/**
 * Spec helper: a `companyMembership` mock where the person loaded last by
 * `prisma.user.findUnique` is an ACTIVE member of one company, with a role and home shop.
 * Fixtures describe that membership as the user's `shop` and `role` (what every
 * single-company account looks like); the code under test reads only the membership.
 */
export function membershipOfLoadedUser(prisma: { user: { findUnique: jest.Mock } }) {
  const loaded = async () =>
    (await prisma.user.findUnique.mock.results.at(-1)?.value) as
      | { shopId: string | null; role: { name: string }; shop: { companyId: string | null } | null }
      | null
      | undefined;
  return {
    findUnique: jest.fn(async () => {
      const u = await loaded();
      return u?.shop?.companyId ? { status: 'ACTIVE', roleId: 'role-1', defaultShopId: u.shopId, role: u.role, defaultShop: u.shop } : null;
    }),
    findMany: jest.fn(async () => {
      const u = await loaded();
      return u?.shop?.companyId
        ? [{ companyId: u.shop.companyId, status: 'ACTIVE', roleId: 'role-1', defaultShopId: u.shopId, joinedAt: new Date(0), company: { companyName: 'Company' }, role: { name: u.role.name } }]
        : [];
    }),
    // Their one company is also their last-used one.
    findFirst: jest.fn(async () => {
      const u = await loaded();
      return u?.shop?.companyId ? { companyId: u.shop.companyId } : null;
    }),
    updateMany: jest.fn().mockResolvedValue({ count: 1 }),
  };
}

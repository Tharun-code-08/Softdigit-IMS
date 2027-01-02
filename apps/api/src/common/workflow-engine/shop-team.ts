import { MembershipStatus, RoleName, type Prisma } from '@prisma/client';

type Db = Pick<Prisma.TransactionClient, 'companyMembership' | 'userShopAccess'>;

/** Look after the stock of a shop: those whose home shop it is, or else all of them. */
const MANAGERS: readonly RoleName[] = [RoleName.INVENTORY_MANAGER, RoleName.PURCHASE_MANAGER];

/**
 * Who is told what happens to the stock of a shop.
 *
 * - Owners: of every shop.
 * - Inventory and purchase managers: of their home shop. Somebody without one looks after all shops, and a shop that no
 *   manager of that role belongs to is looked after by all of them.
 * - Supervisors of a guest house: of their own branches, the home shop and those they were given.
 */
export async function shopTeam(db: Db, companyId: string, shopId: string): Promise<string[]> {
  const members = await db.companyMembership.findMany({
    where: {
      companyId,
      status: MembershipStatus.ACTIVE,
      user: { isActive: true, deletedAt: null },
      role: { name: { in: [RoleName.OWNER, ...MANAGERS, RoleName.SUPERVISOR] } },
    },
    select: { userId: true, defaultShopId: true, role: { select: { name: true } } },
  });
  const withRole = (role: RoleName) => members.filter((member) => member.role.name === role);
  const atHome = <T extends { defaultShopId: string | null }>(people: T[]) => people.filter((person) => person.defaultShopId === shopId);

  const managers = MANAGERS.flatMap((role) => {
    const all = withRole(role);
    return atHome(all).length ? all.filter(({ defaultShopId }) => defaultShopId === shopId || defaultShopId === null) : all;
  });
  const supervisors = withRole(RoleName.SUPERVISOR);
  const elsewhere = supervisors.filter((person) => person.defaultShopId !== shopId).map(({ userId }) => userId);
  // A smaller role in that branch may not show its stock.
  const given = elsewhere.length
    ? await db.userShopAccess.findMany({
        where: { companyId, shopId, userId: { in: elsewhere }, OR: [{ roleId: null }, { role: { name: RoleName.SUPERVISOR } }] },
        select: { userId: true },
      })
    : [];
  return [...new Set([...withRole(RoleName.OWNER), ...managers, ...atHome(supervisors), ...given].map(({ userId }) => userId))];
}

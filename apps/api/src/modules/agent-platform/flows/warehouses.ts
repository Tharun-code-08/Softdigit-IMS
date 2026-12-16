import type { RequestUser } from '@/common/types/request-user';
import { accessibleShopIds } from '@/common/utils/shop-scope';
import type { PrismaService } from '@/prisma/prisma.service';
import { FLOW_LIMITS } from './flow-json-limits';

/** The warehouses a person may act in, active, by name: what every warehouse dropdown offers. Read as this person, in their company. */
export async function loadWarehouses(prisma: PrismaService, user: RequestUser): Promise<Array<{ id: string; name: string }>> {
  const shopIds = accessibleShopIds(user);
  if (shopIds.length === 0) return [];
  const shops = await prisma.shop.findMany({ where: { id: { in: shopIds }, isActive: true }, select: { id: true, shopName: true }, orderBy: { shopName: 'asc' }, take: FLOW_LIMITS.options });
  return shops.map((s) => ({ id: s.id, name: s.shopName }));
}

/** A warehouse the person may act in, active, found again by id. Null when it is not one. */
export async function findWarehouse(prisma: PrismaService, user: RequestUser, id: string): Promise<{ id: string } | null> {
  if (!accessibleShopIds(user).includes(id)) return null;
  return prisma.shop.findFirst({ where: { id, companyId: user.companyId!, isActive: true }, select: { id: true } });
}

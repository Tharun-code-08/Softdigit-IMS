import { resolveRolePermissions } from '@/common/auth/role-permissions';
import type { RequestUser } from '@/common/types/request-user';
import type { PrismaService } from '@/prisma/prisma.service';

/**
 * What the order imports share (#195): who a sync's sales orders are made as,
 * and the customer an online order is booked to.
 */

/** The sync's creator as a signed-in user of the company, or null when that user can no longer act for it. */
export async function syncActingUser(prisma: PrismaService, companyId: string, userId: string | null): Promise<RequestUser | null> {
  if (!userId) return null;
  const user = await prisma.user.findFirst({ where: { id: userId, isActive: true, deletedAt: null, shop: { companyId } }, include: { role: true } });
  if (!user) return null;
  const shops = await prisma.shop.findMany({ where: { companyId }, select: { id: true } });
  return {
    id: user.id,
    email: user.email,
    role: user.role.name,
    shopId: user.shopId,
    companyId,
    tenantShopIds: shops.map((s) => s.id),
    permissions: await resolveRolePermissions(prisma, companyId, user.role),
  };
}

/** Who placed an online order, as the store says, and the codes to book it under. */
export type OrderCustomer = {
  readonly email: string | null;
  readonly phone: string | null;
  readonly name: string;
  /** The code of the customer made for the buyer, when there is an email or a phone. */
  readonly code: string;
  /** The shared customer of orders with neither email nor phone. */
  readonly online: { readonly code: string; readonly name: string };
};

/**
 * The shop's customer with the order's email, else the one made for the buyer (made once, by its
 * code); an order with neither email nor phone goes to the shop's shared online customer.
 */
export async function importCustomer(prisma: PrismaService, user: RequestUser, shopId: string, who: OrderCustomer): Promise<string> {
  if (who.email) {
    const known = await prisma.customer.findFirst({ where: { shopId, email: { equals: who.email, mode: 'insensitive' } }, select: { id: true } });
    if (known) return known.id;
  }
  const online = !who.email && !who.phone;
  const code = online ? who.online.code : who.code;
  const row = await prisma.customer.upsert({
    where: { shopId_customerCode: { shopId, customerCode: code } },
    create: {
      shopId,
      customerCode: code,
      customerName: (online ? who.online.name : who.name || who.email || who.phone || code).slice(0, 200),
      ...(online ? {} : { email: who.email, phone: who.phone }),
      createdById: user.id,
    },
    update: {},
    select: { id: true },
  });
  return row.id;
}

/** Why the sales order rules refused an order (the plan, a validation), from the error they threw. */
export function refusalMessage(err: unknown): string {
  const response = (err as { getResponse?: () => unknown }).getResponse?.();
  return typeof response === 'object' && response && 'message' in response ? String((response as { message: unknown }).message) : (err as Error).message;
}

import { Logger } from '@nestjs/common';
import { MembershipStatus, type Prisma, type Role } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { resolveRolePermissions } from './role-permissions';

type Db = {
  companyMembership: { findUnique: (args: Prisma.CompanyMembershipFindUniqueArgs) => Promise<unknown> };
  shop: { findMany: (args: Prisma.ShopFindManyArgs) => Promise<{ id: string }[]> };
} & Parameters<typeof resolveRolePermissions>[0];

/** The user row a resolution starts from (loaded with system access by the caller). */
export type ResolvableUser = {
  id: string;
  email: string;
  shopId: string | null;
  onboardingStage?: RequestUser['onboardingStage'];
  role: Role;
  shop: { companyId: string | null } | null;
};

type MembershipRow = { status: MembershipStatus; defaultShopId: string | null; role: Role };

const logger = new Logger('MembershipResolver');

/**
 * Builds the request user for one company: the session's active company (`cid` in the
 * access token), or the person's last-used company (users.shop_id) for tokens issued
 * before the active company existed and for callers without a session (WhatsApp).
 *
 * Role, home shop and permissions come from the person's membership in that company.
 * A membership that is not ACTIVE, or a company the person does not belong to, resolves to
 * null and the caller refuses the request.
 *
 * Transitional (slice 4a): when no membership row exists for the last-used company (a
 * write path the trigger did not see), the person's own role and shop are used, exactly as
 * before memberships, and the gap is logged.
 */
export async function resolveRequestUser(db: Db, user: ResolvableUser, cid?: string | null): Promise<RequestUser | null> {
  const homeCompany = user.shop?.companyId ?? null;
  const companyId = cid ?? homeCompany;

  let role: Role = user.role;
  let shopId: string | null = user.shopId;
  if (companyId) {
    const membership = (await db.companyMembership.findUnique({
      where: { userId_companyId: { userId: user.id, companyId } },
      include: { role: true },
    })) as MembershipRow | null;
    if (membership) {
      if (membership.status !== MembershipStatus.ACTIVE) return null;
      role = membership.role;
      shopId = membership.defaultShopId ?? (companyId === homeCompany ? user.shopId : null);
    } else if (companyId === homeCompany) {
      logger.warn(JSON.stringify({ event: 'MEMBERSHIP_MISSING', userId: user.id, companyId }));
    } else {
      return null;
    }
  }

  let tenantShopIds: string[] = [];
  if (companyId) {
    tenantShopIds = (await db.shop.findMany({ where: { companyId }, select: { id: true } })).map((shop) => shop.id);
    if (shopId && !tenantShopIds.includes(shopId)) tenantShopIds.push(shopId);
  } else if (shopId) {
    tenantShopIds = [shopId];
  }

  return {
    id: user.id,
    email: user.email,
    role: role.name,
    shopId,
    companyId,
    tenantShopIds,
    permissions: await resolveRolePermissions(db, companyId, role),
    onboardingStage: user.onboardingStage,
  };
}

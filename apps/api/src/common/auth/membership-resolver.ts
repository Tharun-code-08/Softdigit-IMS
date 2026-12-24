import { Logger } from '@nestjs/common';
import { MembershipStatus, RoleName, type Prisma, type Role } from '@prisma/client';
import type { RequestUser } from '../types/request-user';
import { withHrMarks, type HrMarks } from './hr-marks';
import { resolveRolePermissions } from './role-permissions';
import { lastUsedCompanyId } from './company-members';
import { isShopScopedRole } from '../utils/shop-scope';
import { narrowPermissions } from './shop-permissions';

type Db = {
  companyMembership: Pick<Prisma.TransactionClient['companyMembership'], 'findUnique' | 'findFirst' | 'updateMany'>;
  shop: { findMany: (args: Prisma.ShopFindManyArgs) => Promise<{ id: string }[]> };
  userShopAccess: { findMany: (args: Prisma.UserShopAccessFindManyArgs) => Promise<{ shopId: string; role?: Role | null }[]> };
} & Parameters<typeof resolveRolePermissions>[0];

/** The user row a resolution starts from (loaded with system access by the caller). */
export type ResolvableUser = {
  id: string;
  email: string;
  onboardingStage?: RequestUser['onboardingStage'];
  /** The account's own role: used only when the person has no workspace (yet). */
  role: Role;
};

/** A moment is text when the row comes out of the snapshot's JSON. */
type MembershipRow = { status: MembershipStatus; defaultShopId: string | null; role: Role; ownEmployeeId?: string | null; workEndedAt?: Date | string | null; sendsUntil?: Date | string | null } & HrMarks;

const logger = new Logger('MembershipResolver');

/**
 * Builds the request user for one company: the session's active company (`cid` in the
 * access token), or the person's last-used company (their most recently used membership)
 * for tokens issued before the active company existed and for callers without a session
 * (WhatsApp).
 *
 * Role, home shop and permissions come from the person's membership in that company.
 * A membership that is not ACTIVE, or a company the person does not belong to, resolves to
 * null and the caller refuses the request.
 *
 * Strict since slice 4b: no membership in the company means no access there. A person with
 * no workspace at all (a sign-up before choosing a plan) gets their account role and no shop.
 */
export async function resolveRequestUser(db: Db, user: ResolvableUser, cid?: string | null): Promise<RequestUser | null> {
  const companyId = cid ?? (await lastUsedCompanyId(db, user.id));

  let role: Role = user.role;
  let shopId: string | null = null;
  let marks: HrMarks = {};
  let ownEmployeeId: string | null | undefined;
  let ends: Pick<RequestUser, 'workEndedAt' | 'sendsUntil'> = {};
  if (companyId) {
    const membership = (await db.companyMembership.findUnique({
      where: { userId_companyId: { userId: user.id, companyId } },
      include: { role: true },
    })) as MembershipRow | null;
    if (!membership || membership.status !== MembershipStatus.ACTIVE) {
      if (!membership) logger.warn(JSON.stringify({ event: 'MEMBERSHIP_MISSING', userId: user.id, companyId }));
      return null;
    }
    role = membership.role;
    shopId = membership.defaultShopId;
    marks = { isHr: membership.isHr, seesPay: membership.seesPay };
    ownEmployeeId = membership.ownEmployeeId;
    const { workEndedAt, sendsUntil } = membership;
    // Only a staff login ends with the work.
    if (role.name === RoleName.STAFF && workEndedAt && sendsUntil) ends = { workEndedAt: new Date(workEndedAt), sendsUntil: new Date(sendsUntil) };
  }

  let tenantShopIds: string[] = [];
  if (companyId) {
    tenantShopIds = (await db.shop.findMany({ where: { companyId }, select: { id: true } })).map((shop) => shop.id);
    if (shopId && !tenantShopIds.includes(shopId)) tenantShopIds.push(shopId);
  }

  // B6.1a: company-wide roles act in every shop of the company; a shop-scoped role in its home
  // shop and the shops granted to it there (only shops of this company count).
  const permissions = await resolveRolePermissions(db, companyId, role);
  let accessibleShopIds: string[];
  let shopPermissions: Record<string, string[]> | undefined;
  if (!companyId) {
    accessibleShopIds = shopId ? [shopId] : [];
  } else if (isShopScopedRole(role.name)) {
    const rows = (await db.userShopAccess.findMany({ where: { userId: user.id, companyId }, select: { shopId: true, role: true } })).filter((row) => tenantShopIds.includes(row.shopId));
    accessibleShopIds = [...new Set([...(shopId ? [shopId] : []), ...rows.map((row) => row.shopId)])].filter((id) => tenantShopIds.includes(id));
    // B6.1a-2: a role-in-shop narrows the company role in that granted shop (never the home shop).
    for (const row of rows) {
      if (!row.role || row.shopId === shopId) continue;
      shopPermissions ??= {};
      const inShop = narrowPermissions(permissions, await resolveRolePermissions(db, companyId, row.role));
      // The marks belong to the person, not to a shop: a role-in-shop narrows only what the role gives.
      shopPermissions[row.shopId] = withHrMarks(inShop, marks);
    }
  } else {
    accessibleShopIds = tenantShopIds;
  }

  return {
    id: user.id,
    email: user.email,
    role: role.name,
    shopId,
    companyId,
    tenantShopIds,
    accessibleShopIds,
    ...(shopPermissions ? { shopPermissions } : {}),
    permissions: withHrMarks(permissions, marks),
    ...(marks.isHr ? { isHr: true } : {}),
    ...(marks.seesPay ? { seesPay: true } : {}),
    ...(ownEmployeeId ? { ownEmployeeId } : {}),
    ...ends,
    onboardingStage: user.onboardingStage,
  };
}

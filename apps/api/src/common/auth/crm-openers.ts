import { MembershipStatus, type Prisma } from '@prisma/client';
import type { ModuleAccessService } from '../config/module-access.service';
import type { RequestUser } from '../types/request-user';
import { holdsPermission } from './permission-catalog';
import { resolveRolePermissions } from './role-permissions';

/**
 * Who may open the CRM: they hold the right to see leads, and their company has the CRM on. Which leads they see is another
 * matter (modules/crm/access). Asked where something of the CRM is told outside its own pages: the inbox of the phone app
 * and its pushes.
 */
const RIGHT = 'crm_lead:read';
type Modules = Pick<ModuleAccessService, 'isEnabled'>;
type Db = Pick<Prisma.TransactionClient, 'companyMembership' | 'systemSetting'>;

export const opensCrm = async (modules: Modules, user: RequestUser): Promise<boolean> =>
  Boolean(user.companyId) && holdsPermission(user.permissions, RIGHT) && (await modules.isEnabled(user.companyId!, user.shopId, 'crm'));

/** The same outside a request, for people of several companies at once: "company user" of those who may. Call it with system access. */
export async function crmOpeners(db: Db, modules: Modules, places: { companyId: string; userId: string }[]): Promise<Set<string>> {
  const members = await db.companyMembership.findMany({
    where: {
      status: MembershipStatus.ACTIVE, user: { isActive: true, deletedAt: null },
      companyId: { in: [...new Set(places.map((one) => one.companyId))] }, userId: { in: [...new Set(places.map((one) => one.userId))] },
    },
    select: { companyId: true, userId: true, defaultShopId: true, role: { select: { name: true, permissions: true } } },
  });
  const open = new Set<string>();
  for (const { companyId, userId, defaultShopId, role } of members) {
    if (!holdsPermission(await resolveRolePermissions(db, companyId, role), RIGHT)) continue;
    if (await modules.isEnabled(companyId, defaultShopId, 'crm')) open.add(`${companyId} ${userId}`);
  }
  return open;
}

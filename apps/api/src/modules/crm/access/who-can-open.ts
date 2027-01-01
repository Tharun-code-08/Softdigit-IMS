import { MembershipStatus, type Prisma } from '@prisma/client';
import { ledPeople } from '../../crm-groups/teams';
import { type Assignee, assignees, holders } from '../leads/lead-assignment';
import type { CrmSetup } from '../setup/crm-setup.schema';

/**
 * Who of a shop's people may open this lead or deal: the rule of `crm-access.ts`, seen from the record instead of from the
 * person. Only for naming colleagues. What somebody gets to see is still decided when they ask.
 */
export async function whoCanOpen(db: Prisma.TransactionClient, companyId: string, { shopId, ownerId }: { shopId: string | null; ownerId: string | null }, setup: Pick<CrmSetup, 'shopSeesAll'>): Promise<Assignee[]> {
  if (!shopId) return holders(db, companyId, null, 'crm_lead:company');
  const people = await assignees(db, companyId, shopId);
  if (setup.shopSeesAll || !ownerId) return people;
  // A record of somebody who left is nobody's, and everybody of the shop sees it.
  if ((await db.companyMembership.count({ where: { companyId, userId: ownerId, status: MembershipStatus.ACTIVE } })) === 0) return people;
  const [managers, tree] = await Promise.all([holders(db, companyId, shopId, 'crm_lead:manage'), db.salesPerson.findMany({ where: { companyId }, select: { id: true, parentId: true, isGroup: true, isActive: true, userId: true } })]);
  const may = new Set(managers.map((one) => one.id));
  return people.filter((one) => one.id === ownerId || may.has(one.id) || ledPeople(tree, one.id).includes(ownerId));
}

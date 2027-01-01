import type { Prisma } from '@prisma/client';
import { MembershipStatus } from '@prisma/client';
import { NOT_STAFF } from '../../../common/auth/company-members';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import { resolveRolePermissions } from '../../../common/auth/role-permissions';
import { isShopScopedRole } from '../../../common/utils/shop-scope';
import type { CrmSetup } from '../setup/crm-setup.schema';

type Db = Prisma.TransactionClient;
export type Assignee = { id: string; name: string };
export type LeadPlace = { shopId: string | null; city?: string | null; productGroup?: string | null; sourceKey?: string | null };

/** The people who can work leads of this shop: members with CRM rights whose shops include it. */
export function assignees(db: Db, companyId: string, shopId: string): Promise<Assignee[]> {
  return holders(db, companyId, shopId, 'crm_lead:write');
}

/** Members who hold a right in this shop; without a shop, those whose right is for the whole company. */
export async function holders(db: Db, companyId: string, shopId: string | null, right: 'crm_lead:write' | 'crm_lead:manage' | 'crm_lead:company' | 'crm_config:write'): Promise<Assignee[]> {
  const members = await db.companyMembership.findMany({
    where: { companyId, status: MembershipStatus.ACTIVE, role: NOT_STAFF, user: { isActive: true } },
    select: { defaultShopId: true, role: { select: { name: true, permissions: true } }, user: { select: { id: true, name: true, email: true } } },
  });
  const granted = shopId ? await db.userShopAccess.findMany({ where: { companyId, shopId }, select: { userId: true, role: { select: { name: true, permissions: true } } } }) : [];
  const rights = new Map<string, string[]>();
  const rightsOf = async (role: { name: string; permissions: unknown }) => {
    if (!rights.has(role.name)) rights.set(role.name, await resolveRolePermissions(db, companyId, role));
    return rights.get(role.name)!;
  };
  const people: Assignee[] = [];
  for (const { defaultShopId, role, user } of members) {
    const grant = granted.find((one) => one.userId === user.id);
    if (isShopScopedRole(role.name) && (!shopId || (defaultShopId !== shopId && !grant))) continue;
    if (!holdsPermission(await rightsOf(role), right)) continue;
    // A role in this shop narrows the person there.
    if (isShopScopedRole(role.name) && grant?.role && !holdsPermission(await rightsOf(grant.role), right)) continue;
    people.push({ id: user.id, name: user.name ?? user.email });
  }
  return people.sort((a, b) => a.name.localeCompare(b.name));
}

const same = (a: string, b: string | null | undefined) => a.trim().toLowerCase() === (b ?? '').trim().toLowerCase();

/** The first rule whose filled-in conditions all fit. */
export function ruleFor(setup: Pick<CrmSetup, 'assignment'>, place: LeadPlace): { index: number; userIds: string[] } | null {
  const index = setup.assignment.findIndex(
    (rule) =>
      (rule.shopIds.length === 0 || (place.shopId !== null && rule.shopIds.includes(place.shopId))) &&
      (!rule.sources?.length || (place.sourceKey != null && rule.sources.includes(place.sourceKey))) &&
      (rule.cities.length === 0 || rule.cities.some((city) => same(city, place.city))) &&
      (rule.productGroups.length === 0 || rule.productGroups.some((group) => same(group, place.productGroup))),
  );
  return index < 0 ? null : { index, userIds: setup.assignment[index].userIds };
}

/** Who is next: whoever got a lead longest ago, so a new person comes first. `last` is each one's latest lead. */
export function nextInTurn(userIds: readonly string[], last: ReadonlyMap<string, number>): string | null {
  return [...userIds].sort((a, b) => (last.get(a) ?? 0) - (last.get(b) ?? 0))[0] ?? null;
}

/** Hands out leads by the setup's rules. Kept for a whole list, so an import goes round and not to one person. */
export class Assigner {
  private readonly able = new Map<string, Set<string>>();
  private readonly last = new Map<string, number>();
  private seen = new Set<string>();

  constructor(private readonly db: Db, private readonly companyId: string, private readonly setup: Pick<CrmSetup, 'assignment'>) {}

  /** The person for a lead, or null for the managers' list. */
  async ownerFor(place: LeadPlace): Promise<{ userId: string; rule: string } | null> {
    if (!place.shopId) return null;
    const rule = ruleFor(this.setup, place);
    if (!rule) return null;
    if (!this.able.has(place.shopId)) this.able.set(place.shopId, new Set((await assignees(this.db, this.companyId, place.shopId)).map((one) => one.id)));
    const people = rule.userIds.filter((id) => this.able.get(place.shopId!)!.has(id));
    const unknown = people.filter((id) => !this.seen.has(id));
    if (unknown.length > 0) {
      const rows = await this.db.crmLead.groupBy({ by: ['ownerId'], where: { companyId: this.companyId, ownerId: { in: unknown } }, _max: { createdAt: true } });
      for (const row of rows) if (row.ownerId && row._max.createdAt) this.last.set(row.ownerId, row._max.createdAt.getTime());
      this.seen = new Set([...this.seen, ...unknown]);
    }
    const userId = nextInTurn(people, this.last);
    if (!userId) return null;
    this.last.set(userId, Math.max(Date.now(), ...this.last.values()) + 1);
    return { userId, rule: `Rule ${rule.index + 1}` };
  }
}

/** The person's folder in the sales person tree: their team. */
export async function teamOf(db: Db, companyId: string, userId: string | null): Promise<string | null> {
  if (!userId) return null;
  return (await db.salesPerson.findFirst({ where: { companyId, userId, isGroup: false }, orderBy: { createdAt: 'asc' }, select: { parentId: true } }))?.parentId ?? null;
}

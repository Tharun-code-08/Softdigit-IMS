import { ForbiddenException, NotFoundException } from '@nestjs/common';
import { MembershipStatus, type Prisma } from '@prisma/client';
import { holdsPermission } from '../../../common/auth/permission-catalog';
import type { RequestUser } from '../../../common/types/request-user';
import { NO_SHOP, accessibleShopIds, isShopScopedRole, requireCompanyId } from '../../../common/utils/shop-scope';
import type { CrmSetup } from '../setup/crm-setup.schema';

/**
 * Who may see and work which lead. The only place that turns a person into a lead filter: the list, the board, a
 * single lead, search, export, reports, My day, people and organisations all use it (`crm-access.e2e-spec.ts`
 * tries every route). Hiding something on a screen is not a rule.
 *
 * - `crm_lead:company`: every shop, and the leads that have no shop yet.
 * - `crm_lead:manage` in a shop: every lead of that shop.
 * - otherwise: own leads and unassigned ones of the shops the person works in, or all of them when the setup says so.
 * - who leads a team (the login on its folder of sales persons): also the leads of its people, in those same shops.
 */
export type CrmScope = {
  companyId: string;
  userId: string;
  /** Every shop and the company list. */
  company: boolean;
  /** Shops the person works in. */
  shopIds: string[];
  /** Of those, the ones where the person sees every lead. */
  seenShopIds: string[];
  /** Of those, the ones where the person also gives leads to others and merges people. */
  managedShopIds: string[];
  /** The people of the teams this person leads. */
  teamUserIds: string[];
};

export function crmScope(user: RequestUser, setup: Pick<CrmSetup, 'shopSeesAll'>, teamUserIds: string[] = []): CrmScope {
  const companyId = requireCompanyId(user);
  const shopIds = accessibleShopIds(user);
  const may = (shopId: string, permission: string) => holdsPermission(user.shopPermissions?.[shopId] ?? user.permissions, permission);
  return {
    companyId,
    userId: user.id,
    // A person kept to some shops never gets the whole company, whatever their role's list says.
    company: !isShopScopedRole(user.role) && holdsPermission(user.permissions, 'crm_lead:company'),
    shopIds,
    seenShopIds: shopIds.filter((shopId) => setup.shopSeesAll || may(shopId, 'crm_lead:manage')),
    managedShopIds: shopIds.filter((shopId) => may(shopId, 'crm_lead:manage')),
    teamUserIds,
  };
}

/**
 * Nobody works it: no owner, or an owner who left the company. Asked as "not owned by an active member", because the
 * database hides the row of a person who left, so a condition on that person would never be met.
 */
export const unassigned = (companyId: string): Prisma.CrmLeadWhereInput => ({
  NOT: { owner: { memberships: { some: { companyId, status: MembershipStatus.ACTIVE } } } },
});

/** The leads this person may see. Never one in the Bin: whoever reads leads without this rule stands in `bin-readers.spec.ts`. */
export const visibleLeads = (scope: CrmScope): Prisma.CrmLeadWhereInput => ({ ...theirLeads(scope), deletedAt: null });

function theirLeads(scope: CrmScope): Prisma.CrmLeadWhereInput {
  if (scope.company) return { companyId: scope.companyId };
  const shops = scope.shopIds.length > 0 ? scope.shopIds : [NO_SHOP];
  return {
    companyId: scope.companyId,
    shopId: { in: shops },
    OR: [{ ownerId: { in: [scope.userId, ...scope.teamUserIds] } }, unassigned(scope.companyId), ...(scope.seenShopIds.length > 0 ? [{ shopId: { in: scope.seenShopIds } }] : [])],
  };
}

/** The deals this person may see: the rule for leads, on the deal's own shop and owner. */
export function visibleDeals(scope: CrmScope): Prisma.CrmDealWhereInput {
  if (scope.company) return { companyId: scope.companyId, deletedAt: null };
  const shops = scope.shopIds.length > 0 ? scope.shopIds : [NO_SHOP];
  return {
    companyId: scope.companyId,
    deletedAt: null,
    shopId: { in: shops },
    OR: [{ ownerId: { in: [scope.userId, ...scope.teamUserIds] } }, unownedDeal(scope.companyId), ...(scope.seenShopIds.length > 0 ? [{ shopId: { in: scope.seenShopIds } }] : [])],
  };
}
const unownedDeal = (companyId: string): Prisma.CrmDealWhereInput => ({
  NOT: { owner: { memberships: { some: { companyId, status: MembershipStatus.ACTIVE } } } },
});

/**
 * The parts of chats this person may see: the same rule as for leads. A chat without a shop is for those with the
 * company right. After a handover the earlier part keeps its shop, so the new shop does not see it.
 */
export function visiblePeriods(scope: CrmScope): Prisma.CrmPeriodWhereInput {
  if (scope.company) return { companyId: scope.companyId };
  const shops = scope.shopIds.length > 0 ? scope.shopIds : [NO_SHOP];
  return {
    companyId: scope.companyId,
    shopId: { in: shops },
    OR: [{ ownerId: { in: [scope.userId, ...scope.teamUserIds] } }, unownedPeriod(scope.companyId), ...(scope.seenShopIds.length > 0 ? [{ shopId: { in: scope.seenShopIds } }] : [])],
  };
}
export const unownedPeriod = (companyId: string): Prisma.CrmPeriodWhereInput => ({
  NOT: { owner: { memberships: { some: { companyId, status: MembershipStatus.ACTIVE } } } },
});

/**
 * Who sees a person or a company also without a lead: whoever added it, their team leader, and those who see everything
 * in the shop. Nobody else: somebody who only wrote in a colleague's chat has no owner here, and stays the colleague's.
 */
const addedByThem = (scope: CrmScope) => ({ OR: [{ shopId: { in: scope.shopIds }, ownerId: { in: [scope.userId, ...scope.teamUserIds] } }, { shopId: { in: scope.seenShopIds } }] });

/** People are seen through their leads, also through one in the Bin (only the enquiry was deleted, not the person), through their deals, and by whoever added them. */
export const visibleContacts = (scope: CrmScope): Prisma.CrmContactWhereInput => (scope.company ? { companyId: scope.companyId } : {
  companyId: scope.companyId,
  OR: [{ leads: { some: theirLeads(scope) } }, { deals: { some: visibleDeals(scope) } }, { dealRoles: { some: { deal: visibleDeals(scope) } } }, addedByThem(scope)],
});

/** Companies are seen through their people, and by whoever added them. Whom of its people they see is decided for each. */
export const visibleOrganisations = (scope: CrmScope): Prisma.CrmOrganisationWhereInput => (scope.company ? { companyId: scope.companyId } : {
  companyId: scope.companyId,
  OR: [{ contacts: { some: visibleContacts(scope) } }, addedByThem(scope)],
});

/**
 * The tasks this person may see: their own, those they gave to others, and every one of a shop where they see all leads.
 * None that hangs on a record in the Bin. What it hangs on is told only to whoever may open that (`tasks.service.ts`).
 */
export const visibleTasks = (scope: CrmScope): Prisma.CrmTaskWhereInput => ({
  companyId: scope.companyId,
  AND: [
    { OR: [{ leadId: null }, { lead: { deletedAt: null } }] },
    { OR: [{ dealId: null }, { deal: { deletedAt: null } }] },
    scope.company ? {} : { shopId: { in: scope.shopIds }, OR: [{ assigneeId: { in: [scope.userId, ...scope.teamUserIds] } }, { createdById: scope.userId }, { shopId: { in: scope.seenShopIds } }] },
  ],
});

/** Nothing that hangs on a lead or a deal in the Bin. */
const notBinned = [{ OR: [{ leadId: null }, { lead: { deletedAt: null } }] }, { OR: [{ dealId: null }, { deal: { deletedAt: null } }] }];

/**
 * The meetings this person may see: where they are the host or come along, those they planned, every one of a shop where they
 * see all leads, and those about a lead or a deal they may open. Somebody from another shop sees none of it, also when invited.
 */
export const visibleMeetings = (scope: CrmScope): Prisma.CrmMeetingWhereInput => ({
  companyId: scope.companyId,
  AND: [
    ...notBinned,
    scope.company ? {} : {
      shopId: { in: scope.shopIds },
      OR: [
        { hostId: { in: [scope.userId, ...scope.teamUserIds] } }, { people: { some: { userId: { in: [scope.userId, ...scope.teamUserIds] }, removedAt: null } } }, { createdById: scope.userId },
        { shopId: { in: scope.seenShopIds } }, { lead: visibleLeads(scope) }, { deal: visibleDeals(scope) },
      ],
    },
  ],
});

/** The visits this person may see: their own, those of their team, those they planned for others, and every one of a shop where they see all leads. */
export const visibleVisits = (scope: CrmScope): Prisma.CrmVisitWhereInput => ({
  companyId: scope.companyId,
  AND: [
    { OR: [{ leadId: null }, { lead: { deletedAt: null } }] },
    scope.company ? {} : { shopId: { in: scope.shopIds }, OR: [{ userId: { in: [scope.userId, ...scope.teamUserIds] } }, { createdById: scope.userId }, { shopId: { in: scope.seenShopIds } }] },
  ],
});
/** Where somebody was is for themselves and for whoever manages the shop. Not for a team leader, nor for colleagues who see all leads. */
export const seesPlace = (scope: CrmScope, visit: { userId: string; shopId: string }): boolean => visit.userId === scope.userId || managesShop(scope, visit.shopId);

/**
 * Tickets of the service desk. One about a customer is the whole shop's, as complaints always were. One about somebody who
 * is no customer yet came from a chat or a lead, and those are not everybody's: whoever has it, wrote it, or may see the person.
 */
export const visibleTickets = (scope: CrmScope): Prisma.CrmComplaintWhereInput => (scope.company ? { companyId: scope.companyId } : {
  companyId: scope.companyId,
  shopId: { in: scope.shopIds },
  OR: [{ customerId: { not: null } }, { ownerId: { in: [scope.userId, ...scope.teamUserIds] } }, { createdById: scope.userId }, { shopId: { in: scope.seenShopIds } }, { contact: visibleContacts(scope) }],
});

/**
 * Whose figures a person may read by name, as in a list of who stands where: their own and those of the team they lead, in
 * the shops they work in, and everybody's of a shop where they see all leads.
 */
export const seesLine = (scope: CrmScope, shopId: string, userId: string): boolean =>
  scope.company || scope.seenShopIds.includes(shopId) || (scope.shopIds.includes(shopId) && (userId === scope.userId || scope.teamUserIds.includes(userId)));
/** The same rule for the targets set for them. */
export const visibleTargets = (scope: CrmScope): Prisma.CrmTargetWhereInput => (scope.company ? { companyId: scope.companyId } : {
  companyId: scope.companyId,
  OR: [{ shopId: { in: scope.seenShopIds } }, { shopId: { in: scope.shopIds }, userId: { in: [scope.userId, ...scope.teamUserIds] } }],
});

/** What is in the Bin of the shops this person manages. The same condition fits leads and deals. */
export const binned = (scope: CrmScope) => ({ companyId: scope.companyId, deletedAt: { not: null }, ...(scope.company ? {} : { shopId: { in: scope.managedShopIds } }) });

/** Whether the person gives this shop's leads to others. */
export const managesShop = (scope: CrmScope, shopId: string | null): boolean => scope.company || (shopId !== null && scope.managedShopIds.includes(shopId));

/** A shop the person may put a lead into. Answers the same for a shop of another company and one that is not theirs. */
export function assertCrmShop(scope: CrmScope, shopId: string): void {
  if (!scope.shopIds.includes(shopId)) throw new ForbiddenException('You do not work in this shop');
}

/** The same answer for a lead that does not exist and one the person may not see. */
export const leadNotFound = () => new NotFoundException('Lead not found');

import { MembershipStatus, type Prisma, type RoleName } from '@prisma/client';

/**
 * People of a company are its members (company_memberships), not the users whose
 * last-used shop happens to sit in it: one account can belong to several companies.
 *
 * `memberOf(companyId)` filters users to the company's ACTIVE members; `roles` and
 * `shopIds` narrow by the role and home shop they hold IN THAT COMPANY.
 */
export function memberOf(
  companyId: string,
  opts: { roles?: RoleName[]; shopIds?: string[]; statuses?: MembershipStatus[] } = {},
): Prisma.UserWhereInput {
  return {
    memberships: {
      some: {
        companyId,
        status: opts.statuses ? { in: opts.statuses } : MembershipStatus.ACTIVE,
        ...(opts.roles ? { role: { name: { in: opts.roles } } } : {}),
        ...(opts.shopIds ? { defaultShopId: { in: opts.shopIds } } : {}),
      },
    },
  };
}

/** Include a user's membership in one company, with its role, to read their role and home shop there. */
export function membershipIn(companyId: string) {
  return { memberships: { where: { companyId }, include: { role: true }, take: 1 } } as const;
}

/** The role a user holds in the company their `memberships` were loaded for (`membershipIn`). */
export function roleInCompany<R>(user: { role?: R; memberships?: { role: R }[] }): R {
  const role = user.memberships?.[0]?.role ?? user.role;
  if (!role) throw new Error('Role not loaded');
  return role;
}

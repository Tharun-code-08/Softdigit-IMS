import { MembershipStatus, type Prisma, RoleName } from '@prisma/client';

/** Every role but the staff login. */
export const NOT_STAFF = { name: { not: RoleName.STAFF } } satisfies Prisma.RoleWhereInput;

/**
 * People of a company are its members (company_memberships), not the users whose
 * last-used shop happens to sit in it: one account can belong to several companies.
 *
 * `memberOf(companyId)` filters users to the company's ACTIVE members; `roles` and
 * `shopIds` narrow by the role and home shop they hold IN THAT COMPANY.
 *
 * Staff logins (role STAFF, only the HR app) are left out unless `staff: 'include'` or a list of
 * `roles` asks for them: they are not paid users, and nobody should offer them as an approver.
 */
export function memberOf(
  companyId: string,
  opts: { roles?: RoleName[]; shopIds?: string[]; statuses?: MembershipStatus[]; staff?: 'include' } = {},
): Prisma.UserWhereInput {
  return {
    memberships: {
      some: {
        companyId,
        status: opts.statuses ? { in: opts.statuses } : MembershipStatus.ACTIVE,
        ...(opts.roles ? { role: { name: { in: opts.roles } } } : opts.staff === 'include' ? {} : { role: NOT_STAFF }),
        ...(opts.shopIds ? { defaultShopId: { in: opts.shopIds } } : {}),
      },
    },
  };
}

/** The memberships that take a paid place: active, and not a staff login. */
export function paidMemberships(companyId: string) {
  return { companyId, status: MembershipStatus.ACTIVE, role: NOT_STAFF } satisfies Prisma.CompanyMembershipWhereInput;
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

/** Who works for HR there, until the last day is over. */
export const worksForHrAt = (now = new Date()) => ({ isHr: true, OR: [{ workEndedAt: null }, { workEndedAt: { gt: now } }] }) satisfies Prisma.CompanyMembershipWhereInput;

/** Who may open HR there: the Owners, and who works for HR. The same people as isOwnerOrHr (hr-office.service) in a request. */
export const mayOpenHrAt = (now = new Date()) =>
  ({ status: MembershipStatus.ACTIVE, user: { isActive: true, deletedAt: null }, OR: [{ role: { name: RoleName.OWNER } }, worksForHrAt(now)] }) satisfies Prisma.CompanyMembershipWhereInput;

type MembershipDb = { companyMembership: Pick<Prisma.TransactionClient['companyMembership'], 'findFirst' | 'updateMany'> };

/** Most recently used first; a membership never used yet falls back to the earliest joined. */
export const LAST_USED_FIRST: Prisma.CompanyMembershipOrderByWithRelationInput[] = [
  { lastUsedAt: { sort: 'desc', nulls: 'last' } },
  { joinedAt: 'asc' },
];

/**
 * The company a person last worked in: their most recently used ACTIVE membership. Null
 * when they belong to none. Reads across companies, so call it with system access.
 */
export async function lastUsedCompanyId(db: MembershipDb, userId: string): Promise<string | null> {
  const row = await db.companyMembership.findFirst({
    where: { userId, status: MembershipStatus.ACTIVE },
    orderBy: LAST_USED_FIRST,
    select: { companyId: true },
  });
  return row?.companyId ?? null;
}

/** Records that the person opened this company now, so their next sign-in opens it. */
export async function markLastUsed(db: MembershipDb, userId: string, companyId: string): Promise<void> {
  await db.companyMembership.updateMany({ where: { userId, companyId }, data: { lastUsedAt: new Date() } });
}

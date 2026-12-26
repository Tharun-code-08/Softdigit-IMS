import { MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import { TenantContext } from '../../common/tenant/tenant-context';
import type { RequestUser } from '../../common/types/request-user';
import { companyToday } from '../../common/utils/tenant-today';
import type { PrismaService } from '../../prisma/prisma.service';
import { ruleOn, type RuleLine } from './company-rules';
import { loadCompanyRules } from './company-rules.loader';

export type HrContact = { userId: string; name: string; role: 'OWNER' | 'HR' };

const WORKS_FOR_HR = () => ({ isHr: true, OR: [{ workEndedAt: null }, { workEndedAt: { gt: new Date() } }] }) satisfies Prisma.CompanyMembershipWhereInput;
const ACTIVE = { status: MembershipStatus.ACTIVE, user: { isActive: true } } satisfies Prisma.CompanyMembershipWhereInput;

/** The active logins that work for HR and are not an Owner's, as HrRules asks for a person. */
export async function hrLogins(prisma: PrismaService, companyId: string): Promise<Pick<RequestUser, 'id' | 'companyId' | 'role' | 'isHr' | 'ownEmployeeId'>[]> {
  const members = await TenantContext.runWithSystemAccess(() =>
    prisma.companyMembership.findMany({ where: { companyId, ...ACTIVE, ...WORKS_FOR_HR(), role: { name: { not: RoleName.OWNER } } }, select: { userId: true, ownEmployeeId: true, role: { select: { name: true } } } }),
  );
  return members.map(({ userId, ownEmployeeId, role }) => ({ id: userId, companyId, role: role.name, isHr: true, ownEmployeeId: ownEmployeeId ?? undefined }));
}

/** Who can stand for HR now: the active Owners, then the active logins that work for HR and whose last day is not over; who joined first comes first. */
export const possibleContacts = (prisma: PrismaService, companyId: string): Promise<HrContact[]> => TenantContext.runWithSystemAccess(() => contactsIn(prisma, companyId));

/** The same in a transaction of the company. */
export async function contactsIn(db: Pick<Prisma.TransactionClient, 'companyMembership'>, companyId: string): Promise<HrContact[]> {
  const members = await db.companyMembership.findMany({
    where: { companyId, ...ACTIVE, OR: [{ role: { name: RoleName.OWNER } }, WORKS_FOR_HR()] },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, role: { select: { name: true } }, user: { select: { name: true } } },
  });
  const contacts = members.map(({ userId, role, user }): HrContact => ({ userId, name: user.name, role: role.name === RoleName.OWNER ? 'OWNER' : 'HR' }));
  return [...contacts.filter(({ role }) => role === 'OWNER'), ...contacts.filter(({ role }) => role === 'HR')];
}

/**
 * The person who stands for HR in a company at this moment. Everybody asks here: the setting alone can name a login that is
 * blocked, gone, or no longer in HR, and then it is the Owner. Null only for a company without an active Owner. Works
 * outside a request too, and never inside a transaction: it has a connection of its own.
 */
export function hrContact(prisma: PrismaService, companyId: string): Promise<HrContact | null> {
  return TenantContext.runWithSystemAccess(async () => {
    const [lines, today, possible] = await Promise.all([loadCompanyRules(prisma, companyId), companyToday(prisma, companyId), possibleContacts(prisma, companyId)]);
    return contactAmong(possible, lines, today);
  });
}

/** Which of them it is: the one that the setting names, otherwise the first Owner. */
export function contactAmong(possible: readonly HrContact[], lines: readonly RuleLine[], today: Date): HrContact | null {
  const named = ruleOn(lines, 'HR_CONTACT', today);
  return possible.find(({ userId }) => userId === named) ?? possible.find(({ role }) => role === 'OWNER') ?? null;
}

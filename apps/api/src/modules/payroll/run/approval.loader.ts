import { MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import type { HrAction } from '../../employees/hr-history';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import { type HrLogin, whyNotApprove } from './approval';

type Tx = Prisma.TransactionClient;

/**
 * Everybody who works for HR beside the Owner, with every staff record that is theirs: the one that the login is linked to, the one
 * with which it joined the HR app, and the one that the Owner named. A paused login counts only with its records, because nobody can
 * use it.
 */
export async function loadHrLogins(db: Tx, companyId: string): Promise<HrLogin[]> {
  const logins = await db.companyMembership.findMany({
    where: { companyId, isHr: true, status: { not: MembershipStatus.REMOVED }, role: { name: { not: RoleName.OWNER } } },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, status: true, ownEmployeeId: true, user: { select: { name: true, email: true, isActive: true } } },
  });
  const userId = { in: logins.map((login) => login.userId) };
  const [linked, joined, invited, invitations] = await Promise.all([
    db.employee.findMany({ where: { companyId, userId }, select: { id: true, userId: true } }),
    db.staffLogin.findMany({ where: { companyId, userId }, select: { employeeId: true, userId: true } }),
    db.hrHistory.findMany({ where: { companyId, action: 'HR_JOINED' satisfies HrAction, actorId: userId }, select: { actorId: true } }),
    db.userInvitation.findMany({ where: { isHr: true, consumedAt: { not: null }, shop: { companyId } }, orderBy: { consumedAt: 'desc' }, select: { email: true, employeeId: true } }),
  ]);
  return logins.map(({ userId: id, status, ownEmployeeId, user }) => {
    const employeeIds = [
      ...(ownEmployeeId ? [ownEmployeeId] : []), ...linked.filter((record) => record.userId === id).map((record) => record.id),
      ...joined.filter((login) => login.userId === id).map((login) => login.employeeId),
    ];
    // Who invites to HR names the record, or says that the person is not in the staff list. That counts for whoever has joined by the
    // invitation: one that was cancelled is marked as used too.
    const invitation = invited.some(({ actorId }) => actorId === id) && invitations.find(({ email }) => email.toLowerCase() === user.email.toLowerCase());
    const isKnown = employeeIds.length > 0 || (invitation && !invitation.employeeId) || status !== MembershipStatus.ACTIVE || !user.isActive;
    return { name: user.name, employeeIds: isKnown ? employeeIds : null };
  });
}

/** Why this person may not approve a run with payslips of these people, by the setting of today; null: they may. */
export async function whyNotApproveNow(db: Tx, user: RequestUser, companyId: string, employeeIds: string[]): Promise<string | null> {
  const [rules, today, logins] = await Promise.all([loadCompanyRules(db, companyId), companyToday(db, companyId), loadHrLogins(db, companyId)]);
  return whyNotApprove(user, ruleOn(rules, 'PAYROLL_APPROVAL', today), logins, new Set(employeeIds));
}

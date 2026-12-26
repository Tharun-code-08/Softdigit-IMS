import { MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../../common/types/request-user';
import { companyToday } from '../../../common/utils/tenant-today';
import type { HrAction, HrChange } from '../../employees/hr-history';
import { ruleOn } from '../../hr-settings/company-rules';
import { loadCompanyRules } from '../../hr-settings/company-rules.loader';
import { type HrLogin, whyNotApprove } from './approval';

type Tx = Prisma.TransactionClient;

/** The two ways to become somebody who works for HR: by an invitation, and beside a role that the person has. */
const JOINED = 'HR_JOINED' satisfies HrAction;
const BECAME_HR = [JOINED, 'HR_GIVEN'] satisfies HrAction[];

/**
 * Everybody who works for HR beside the Owner, with every staff record that is theirs: the one that the login is linked to, the one
 * with which it joined the HR app, the one that the Owner named, and each with the email of the login, because whoever left and came
 * back has two. A paused login counts only with its records, because nobody can
 * use it.
 */
export async function loadHrLogins(db: Tx, companyId: string): Promise<HrLogin[]> {
  const logins = await db.companyMembership.findMany({
    where: { companyId, isHr: true, status: { not: MembershipStatus.REMOVED }, role: { name: { not: RoleName.OWNER } } },
    orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
    select: { userId: true, status: true, ownEmployeeId: true, user: { select: { name: true, email: true, isActive: true } } },
  });
  const userId = { in: logins.map((login) => login.userId) };
  const [linked, joined, sameEmail, rights, invitations] = await Promise.all([
    db.employee.findMany({ where: { companyId, userId }, select: { id: true, userId: true } }),
    db.staffLogin.findMany({ where: { companyId, userId }, select: { employeeId: true, userId: true } }),
    db.employee.findMany({ where: { companyId, email: { in: logins.map(({ user }) => user.email), mode: 'insensitive' } }, select: { id: true, email: true } }),
    db.hrHistory.findMany({ where: { companyId, action: { in: BECAME_HR } }, orderBy: [{ createdAt: 'desc' }, { id: 'desc' }], select: { action: true, changes: true } }),
    db.userInvitation.findMany({ where: { isHr: true, consumedAt: { not: null }, shop: { companyId } }, orderBy: { consumedAt: 'desc' }, select: { email: true, employeeId: true } }),
  ]);
  return logins.map(({ userId: id, status, ownEmployeeId, user }) => {
    const hasEmail = ({ email }: { email: string | null }) => email?.toLowerCase() === user.email.toLowerCase();
    const named = [
      ...(ownEmployeeId ? [ownEmployeeId] : []), ...linked.filter((record) => record.userId === id).map((record) => record.id),
      ...joined.filter((login) => login.userId === id).map((login) => login.employeeId),
    ];
    const byEmail = sameEmail.filter(hasEmail).map((record) => record.id);
    // Who invites to HR names the record, or says that the person is not in the staff list. That counts for whoever has joined by the
    // invitation, because one that was cancelled is marked as used too, and only until HR is given again without one. A record with
    // the email of the login adds to what is known and never answers whose the login is: it can be an old one.
    const hasJoined = rights.find(({ changes }) => (changes as HrChange[]).some(({ field, to }) => field === 'userId' && to === id))?.action === JOINED;
    const invitation = hasJoined && !byEmail.length && invitations.find(hasEmail);
    const isKnown = named.length > 0 || (invitation && !invitation.employeeId) || status !== MembershipStatus.ACTIVE || !user.isActive;
    return { name: user.name, employeeIds: isKnown ? [...named, ...byEmail] : null };
  });
}

/** Why this person may not approve a run with payslips of these people, by the setting of today; null: they may. */
export async function whyNotApproveNow(db: Tx, user: RequestUser, companyId: string, employeeIds: string[]): Promise<string | null> {
  const [rules, today, logins] = await Promise.all([loadCompanyRules(db, companyId), companyToday(db, companyId), loadHrLogins(db, companyId)]);
  return whyNotApprove(user, ruleOn(rules, 'PAYROLL_APPROVAL', today), logins, new Set(employeeIds));
}

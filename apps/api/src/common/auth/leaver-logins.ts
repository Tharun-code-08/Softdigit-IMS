import { type CompanyMembership, MembershipStatus, type Prisma, RoleName } from '@prisma/client';
import { TenantContext } from '../tenant/tenant-context';
import type { RequestUser } from '../types/request-user';
import { lastUsedCompanyId } from './company-members';
import { endSessionsIn } from './company-sessions';
import { assertMayTouchLogin } from './pay-logins';
import { NO_HR_CODE } from './staff-login';

const { ACTIVE, SUSPENDED } = MembershipStatus;

/** From `workEndedAt` on a login only sends what waits on the phone, and that until `sendsUntil`. */
export type LoginEnds = { workEndedAt: Date; sendsUntil: Date };
type Login = Pick<CompanyMembership, 'status' | 'workEndedAt' | 'sendsUntil'>;
type MembershipDb = Parameters<typeof lastUsedCompanyId>[0];
/** The employee whose logins these are. */
type Leaver = { companyId: string; employeeId: string; userId: string | null };

const isSameTime = (a: Date | null, b: Date | null) => (a?.getTime() ?? null) === (b?.getTime() ?? null);
const isOver = (ends: LoginEnds | null, now: Date) => ends !== null && ends.sendsUntil <= now;

/**
 * What becomes of a staff login when the work of its person ends, or goes on. Null: it stays as it is. One that HR has
 * blocked stays blocked: that clears both moments, while closing it here writes them. One that was closed for this same last
 * day stays closed, whatever else of the day is put right.
 */
export function nextLogin(login: Login, ends: LoginEnds | null, now: Date): Login | null {
  const { workEndedAt = null, sendsUntil = null } = ends ?? {};
  if (login.status === SUSPENDED && (!login.workEndedAt || isOver(ends, now) || isSameTime(login.workEndedAt, workEndedAt))) return null;
  const status = isOver(ends, now) ? SUSPENDED : ACTIVE;
  return status === login.status && isSameTime(login.workEndedAt, workEndedAt) && isSameTime(login.sendsUntil, sendsUntil) ? null : { status, workEndedAt, sendsUntil };
}

/** One that is open, or that was closed or blocked. */
const STAFF_LOGINS = { role: { name: RoleName.STAFF }, status: { in: [ACTIVE, SUSPENDED] } } satisfies Prisma.CompanyMembershipWhereInput;
const LOGIN = { status: true, workEndedAt: true, sendsUntil: true } as const;
/** The one for the HR app, and one that works for HR alone. A paid login is never among them; it belongs to the list of users. */
const loginsOf = ({ companyId, employeeId, userId }: Leaver) =>
  ({ companyId, ...STAFF_LOGINS, OR: [{ ownEmployeeId: employeeId }, ...(userId ? [{ userId }] : [])] }) satisfies Prisma.CompanyMembershipWhereInput;

/**
 * Brings the staff logins of an employee in line with the end of their work, with the employee locked. `db` reads outside the
 * transaction, because the person's other companies lie outside this one. `actor`: whoever changes the last day, if somebody does.
 */
export async function settleStaffLogins(
  tx: Prisma.TransactionClient, db: MembershipDb, leaver: Leaver, ends: LoginEnds | null, now: Date, actor?: RequestUser,
): Promise<{ closed: boolean; opened: boolean; cancelled: boolean }> {
  const { companyId, employeeId } = leaver;
  const done = { closed: false, opened: false, cancelled: false };
  const logins = await tx.companyMembership.findMany({ where: loginsOf(leaver), select: { ...LOGIN, id: true, userId: true } });
  for (const { id, userId, ...login } of logins) {
    const next = nextLogin(login, ends, now);
    if (!next) continue;
    const [closes, opens] = [SUSPENDED, ACTIVE].map((status) => next.status === status && login.status !== status);
    if (opens && actor) await assertMayTouchLogin(tx, actor, userId);
    const isLastUsed = closes && (await TenantContext.runWithSystemAccess(() => lastUsedCompanyId(db, userId))) === companyId;
    // By the status that was read: HR may have blocked the login a moment ago.
    const { count } = await tx.companyMembership.updateMany({ where: { id, status: login.status }, data: next });
    if (!count) continue;
    if (closes) await endSessionsIn(tx, userId, companyId, isLastUsed);
    done.closed ||= closes;
    done.opened ||= opens;
  }
  if (isOver(ends, now)) {
    await tx.staffLogin.updateMany({ where: { companyId, employeeId, codeHash: { not: null } }, data: NO_HR_CODE });
    done.cancelled = (await tx.staffLogin.deleteMany({ where: { companyId, employeeId, joinedAt: null } })).count > 0;
  }
  return done;
}

export const hasOpenStaffLogin = async (db: Pick<Prisma.TransactionClient, 'companyMembership'>, leaver: Leaver): Promise<boolean> =>
  (await db.companyMembership.count({ where: { ...loginsOf(leaver), status: ACTIVE } })) > 0;

/** Of all these people of a company, the ones who need settleStaffLogins. */
export async function withLoginToSettle(
  db: Pick<Prisma.TransactionClient, 'companyMembership' | 'staffLogin'>, companyId: string, people: (Omit<Leaver, 'companyId'> & { ends: LoginEnds | null })[], now: Date,
): Promise<Set<string>> {
  const [logins, invitations] = await Promise.all([
    db.companyMembership.findMany({ where: { companyId, ...STAFF_LOGINS }, select: { ...LOGIN, userId: true, ownEmployeeId: true } }),
    db.staffLogin.findMany({ where: { companyId, OR: [{ joinedAt: null }, { codeHash: { not: null } }] }, select: { employeeId: true } }),
  ]);
  const endsOf = new Map(people.map(({ employeeId, ends }) => [employeeId, ends]));
  const employeeOf = new Map(people.map(({ employeeId, userId }) => [userId, employeeId]));
  const found = new Set<string>();
  for (const { userId, ownEmployeeId, ...login } of logins) {
    for (const employeeId of [ownEmployeeId, employeeOf.get(userId)]) if (employeeId && nextLogin(login, endsOf.get(employeeId) ?? null, now)) found.add(employeeId);
  }
  for (const { employeeId } of invitations) if (isOver(endsOf.get(employeeId) ?? null, now)) found.add(employeeId);
  return found;
}

/** Where no login ends by itself, because the company does not have that part of HR any more. */
export async function forgetLoginEnds(db: Pick<Prisma.TransactionClient, 'companyMembership'>, companyId: string): Promise<void> {
  await db.companyMembership.updateMany({ where: { companyId, status: ACTIVE, workEndedAt: { not: null } }, data: { workEndedAt: null, sendsUntil: null } });
}

/** Who stands for what the server does by itself: the Owner who joined the company first. */
export async function firstOwnerId(db: Pick<Prisma.TransactionClient, 'companyMembership'>, companyId: string): Promise<string | null> {
  const owner = await db.companyMembership.findFirst({ where: { companyId, status: ACTIVE, role: { name: RoleName.OWNER } }, orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }], select: { userId: true } });
  return owner?.userId ?? null;
}

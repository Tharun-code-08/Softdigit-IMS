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
const isPast = (moment: Date | null | undefined, now: Date) => !!moment && moment <= now;
const isOver = (ends: LoginEnds | null, now: Date) => isPast(ends?.sendsUntil, now);

/** Somebody who came back has a second record, and one login can belong to both. It ends with the later one. */
const later = (a: LoginEnds | null, b: LoginEnds | null): LoginEnds | null => a && b && {
  workEndedAt: a.workEndedAt > b.workEndedAt ? a.workEndedAt : b.workEndedAt, sendsUntil: a.sendsUntil > b.sendsUntil ? a.sendsUntil : b.sendsUntil,
};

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
/** The invitations to work for HR alone that somebody could still accept. */
const openHrInvitations = (companyId: string, now: Date) => ({ isHr: true, consumedAt: null, expiresAt: { gt: now }, shop: { companyId } }) satisfies Prisma.UserInvitationWhereInput;

type Settling = {
  /** When the work of this employee ends; null while it goes on. */
  ends: LoginEnds | null;
  /** The same of another employee of the company; undefined when there is none. */
  endsOf: (other: Prisma.EmployeeWhereInput) => Promise<LoginEnds | null | undefined>;
  now: Date;
  /** Whoever changes the last day, if somebody does. */
  actor?: RequestUser;
};
/** `hrInvitations`: the addresses whose invitation to work for HR alone was cancelled. */
type Settled = { closed: boolean; opened: boolean; cancelled: boolean; hrInvitations: string[] };

/**
 * Brings the staff logins of an employee in line with the end of their work, with the employee locked. `db` reads outside the
 * transaction, because the person's other companies lie outside this one.
 */
export async function settleStaffLogins(tx: Prisma.TransactionClient, db: MembershipDb, leaver: Leaver, { ends, endsOf, now, actor }: Settling): Promise<Settled> {
  const { companyId, employeeId } = leaver;
  const done: Settled = { closed: false, opened: false, cancelled: false, hrInvitations: [] };
  const logins = await tx.companyMembership.findMany({ where: loginsOf(leaver), select: { ...LOGIN, id: true, userId: true, roleId: true, ownEmployeeId: true } });
  for (const { id, userId, roleId, ownEmployeeId, ...login } of logins) {
    const other = await endsOf(ownEmployeeId && ownEmployeeId !== employeeId ? { id: ownEmployeeId } : { userId, id: { not: employeeId } });
    const next = nextLogin(login, other === undefined ? ends : later(ends, other), now);
    if (!next) continue;
    const [closes, opens] = [SUSPENDED, ACTIVE].map((status) => next.status === status && login.status !== status);
    // Also in the days in which the phone may only send: what the login sees was closed with the last day.
    const givesBack = opens || (isPast(login.workEndedAt, now) && !isPast(next.workEndedAt, now));
    if (givesBack && actor) await assertMayTouchLogin(tx, actor, userId);
    const isLastUsed = closes && (await TenantContext.runWithSystemAccess(() => lastUsedCompanyId(db, userId))) === companyId;
    // By the status and the role that were read: a moment ago HR may have blocked the login, or the Owner made it a paid one.
    const { count } = await tx.companyMembership.updateMany({ where: { id, roleId, status: login.status }, data: next });
    if (!count) continue;
    if (closes) await endSessionsIn(tx, userId, companyId, isLastUsed);
    done.closed ||= closes;
    done.opened ||= opens;
  }
  if (isOver(ends, now)) {
    await tx.staffLogin.updateMany({ where: { companyId, employeeId, codeHash: { not: null } }, data: NO_HR_CODE });
    done.cancelled = (await tx.staffLogin.deleteMany({ where: { companyId, employeeId, joinedAt: null } })).count > 0;
  }
  // With the last day: these pages have nothing that waits on a phone.
  if (isPast(ends?.workEndedAt, now)) {
    for (const { id, email } of await tx.userInvitation.findMany({ where: { ...openHrInvitations(companyId, now), employeeId }, select: { id: true, email: true } })) {
      if ((await tx.userInvitation.updateMany({ where: { id, consumedAt: null }, data: { consumedAt: now } })).count) done.hrInvitations.push(email);
    }
  }
  return done;
}

/** When the last open staff login of an employee closes by itself. Null without one, and while none is to close. */
export async function staffLoginSendsUntil(db: Pick<Prisma.TransactionClient, 'companyMembership'>, leaver: Leaver): Promise<Date | null> {
  const last = await db.companyMembership.findFirst({ where: { ...loginsOf(leaver), status: ACTIVE }, orderBy: { sendsUntil: { sort: 'desc', nulls: 'first' } }, select: { sendsUntil: true } });
  return last?.sendsUntil ?? null;
}

/** Whether a login that works for HR alone is open, or was closed with the last day. Null without one, and when HR has blocked it. */
export async function hrLoginState(db: Pick<Prisma.TransactionClient, 'companyMembership'>, leaver: Leaver): Promise<'OPEN' | 'CLOSED' | null> {
  const logins = await db.companyMembership.findMany({ where: { ...loginsOf(leaver), isHr: true }, select: { status: true, workEndedAt: true } });
  if (logins.some(({ status }) => status === ACTIVE)) return 'OPEN';
  return logins.some(({ workEndedAt }) => workEndedAt) ? 'CLOSED' : null;
}

/** Of all these people of a company, the ones who need settleStaffLogins. */
export async function withLoginToSettle(
  db: Pick<Prisma.TransactionClient, 'companyMembership' | 'staffLogin' | 'userInvitation'>, companyId: string, people: (Omit<Leaver, 'companyId'> & { ends: LoginEnds | null })[], now: Date,
): Promise<Set<string>> {
  const [logins, invitations, hrInvitations] = await Promise.all([
    db.companyMembership.findMany({ where: { companyId, ...STAFF_LOGINS }, select: { ...LOGIN, userId: true, ownEmployeeId: true } }),
    db.staffLogin.findMany({ where: { companyId, OR: [{ joinedAt: null }, { codeHash: { not: null } }] }, select: { employeeId: true } }),
    db.userInvitation.findMany({ where: { ...openHrInvitations(companyId, now), employeeId: { not: null } }, select: { employeeId: true } }),
  ]);
  const byId = new Map(people.map((person) => [person.employeeId, person]));
  const byUser = new Map(people.map((person) => [person.userId, person]));
  const found = new Set<string>();
  for (const { userId, ownEmployeeId, ...login } of logins) {
    const records = [byUser.get(userId), ownEmployeeId ? byId.get(ownEmployeeId) : undefined].flatMap((record) => record ?? []);
    if (!records.length) continue;
    const ends = records.map((record) => record.ends).reduce(later);
    // The record that goes on longest: its last day is the one that the history names.
    if (nextLogin(login, ends, now)) found.add(records.find((record) => isSameTime(record.ends?.workEndedAt ?? null, ends?.workEndedAt ?? null))!.employeeId);
  }
  for (const { employeeId } of invitations) if (isOver(byId.get(employeeId)?.ends ?? null, now)) found.add(employeeId);
  for (const { employeeId } of hrInvitations) if (isPast(byId.get(employeeId!)?.ends?.workEndedAt, now)) found.add(employeeId!);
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

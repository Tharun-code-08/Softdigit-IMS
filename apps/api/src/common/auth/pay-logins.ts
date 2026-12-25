import { MembershipStatus, Prisma, type Role, RoleName } from '@prisma/client';
import { withHrMarks } from './hr-marks';
import { hrRefusal } from './hr-office.service';
import { hasRealEmail } from './no-email';
import { holdsPermission, OWNER_GRANTED_PERMISSIONS } from './permission-catalog';
import { resolveRolePermissions } from './role-permissions';

/**
 * Logins that see salaries or bank numbers: the Owner's, HR's, and everybody's whose role or mark says so. Whoever could
 * change such a login could use it, so only the Owner does. What counts is what the login may really do, not its role.
 */
type Db = Pick<Prisma.TransactionClient, 'companyMembership' | 'systemSetting'>;

export type Place = { status: MembershipStatus; role: Role; isHr: boolean; seesPay: boolean | null; rights: string[] };

/** A person's role, marks and rights in one company, or null when they never were there. */
export async function placeIn(db: Db, companyId: string, userId: string): Promise<Place | null> {
  const membership = await db.companyMembership.findUnique({ where: { userId_companyId: { userId, companyId } }, include: { role: true } });
  if (!membership) return null;
  const { status, role, isHr, seesPay } = membership;
  return { status, role, isHr, seesPay, rights: withHrMarks(await resolveRolePermissions(db, companyId, role), membership) };
}

export const givesPay = (roleName: RoleName, rights: string[]) =>
  roleName === RoleName.OWNER || OWNER_GRANTED_PERMISSIONS.some((permission) => holdsPermission(rights, permission));
export const seesPayIn = (place: Pick<Place, 'role' | 'rights'>) => givesPay(place.role.name, place.rights);

/** Which of these logins see salaries here. A paused login still counts, as in assertMayTouchLogin. */
export async function payLoginsAmong(db: Db, companyId: string, userIds: string[]): Promise<Set<string>> {
  const memberships = await db.companyMembership.findMany({ where: { companyId, userId: { in: userIds }, status: { not: MembershipStatus.REMOVED } }, include: { role: true } });
  // Many people and few roles: the rights of each role are read once.
  const roles = new Map(memberships.map(({ role }) => [role.id, role]));
  const rights = new Map(await Promise.all([...roles].map(async ([id, role]) => [id, await resolveRolePermissions(db, companyId, role)] as const)));
  return new Set(memberships.flatMap((membership) => (givesPay(membership.role.name, withHrMarks(rights.get(membership.role.id)!, membership)) ? [membership.userId] : [])));
}

export const payLoginRefusal = () => hrRefusal('OWNER_ONLY', 'This login can see salaries. Only the organisation owner can change it.');

export async function assertMayTouchLogin(db: Db, actor: { role: RoleName; companyId: string | null }, userId: string | null | undefined): Promise<void> {
  if (actor.role === RoleName.OWNER || !actor.companyId || !userId) return;
  const place = await placeIn(db, actor.companyId, userId);
  // A paused login still counts: it can be opened again.
  if (place && place.status !== MembershipStatus.REMOVED && seesPayIn(place)) throw payLoginRefusal();
}

/** Changes to one person's place take turns, so a check of the login and the write after it belong together. */
export async function lockPlace(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, userId: string): Promise<void> {
  await tx.$queryRaw`SELECT id FROM company_memberships WHERE company_id = ${companyId}::uuid AND user_id = ${userId}::uuid FOR UPDATE`;
}

export const LOGIN_PROOF = { email: true, mfaEnabled: true, mfaOwnSince: true, loginProvenAt: true, loginProvenFor: true } satisfies Prisma.UserSelect;
export type LoginProof = Prisma.UserGetPayload<{ select: typeof LOGIN_PROOF }>;

export type LoginProblem = 'HR_NEEDS_EMAIL' | 'HR_NEEDS_OWN_PASSWORD' | 'HR_NEEDS_TWO_STEP' | 'HR_NEEDS_NEW_TWO_STEP';

/** For the Owner, about somebody else. The door says it to the person (hr-door.service.ts). */
const PROBLEMS: Record<LoginProblem, string> = {
  HR_NEEDS_EMAIL: 'This login has no email address yet.',
  HR_NEEDS_OWN_PASSWORD: 'This person has to choose their own password first, with "Forgot password" on the sign-in page.',
  HR_NEEDS_TWO_STEP: 'This person has to turn on two-step verification first, signed in with their own password.',
  HR_NEEDS_NEW_TWO_STEP: 'This person has to turn two-step verification off and on again, signed in with their own password.',
};

const isProven = (login: Pick<LoginProof, 'email' | 'loginProvenAt' | 'loginProvenFor'>) => login.loginProvenAt !== null && login.loginProvenFor === login.email;

/**
 * What is missing before a login may open the HR pages. First the person proves the login is theirs, for the address it
 * has now. Then they turn two-step on, in a sign-in with that password; one from before, or from another kind of sign-in,
 * does not count.
 */
export function loginProblem(login: LoginProof): LoginProblem | null {
  if (!hasRealEmail(login.email)) return 'HR_NEEDS_EMAIL';
  if (!isProven(login)) return 'HR_NEEDS_OWN_PASSWORD';
  if (!login.mfaEnabled) return 'HR_NEEDS_TWO_STEP';
  return login.mfaOwnSince ? null : 'HR_NEEDS_NEW_TWO_STEP';
}

export const describeProblem = (code: LoginProblem) => ({ code, message: PROBLEMS[code] });

/**
 * Whether this sign-in was opened with the password the person proved to be their own: not by a number, Google or HR's
 * code, and not with an older password in the moment the new one was chosen.
 */
export async function isOwnSignIn(db: Pick<Prisma.TransactionClient, 'session'>, userId: string, sessionId: string | null | undefined): Promise<boolean> {
  if (!sessionId) return false;
  const session = await db.session.findFirst({
    where: { id: sessionId, userId, revokedAt: null },
    select: { passwordSetAt: true, user: { select: { email: true, passwordChangedAt: true, loginProvenAt: true, loginProvenFor: true } } },
  });
  return !!session?.passwordSetAt && isProven(session.user) && session.passwordSetAt.getTime() === session.user.passwordChangedAt?.getTime();
}

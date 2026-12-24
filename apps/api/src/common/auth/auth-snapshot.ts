import { MembershipStatus, Prisma, type OnboardingStage, type Role } from '@prisma/client';
import { resolveRequestUser } from './membership-resolver';
import { rolePermissionsKey } from './role-permissions';

type SnapshotRow = {
  id: string;
  email: string;
  isActive: boolean;
  onboardingRequired: boolean;
  onboardingStage: OnboardingStage;
  passwordChangedAt: Date | null;
  sessionsRevokedAt: Date | null;
  role: Role;
  companyId: string | null;
  membership: { status: MembershipStatus; defaultShopId: string | null; isHr: boolean; seesPay: boolean | null; ownEmployeeId: string | null; workEndedAt: string | null; sendsUntil: string | null; role: Role } | null;
  shopIds: string[] | null;
  shopAccess: { shopId: string; role: Role | null }[] | null;
  roleOverrides: Prisma.JsonValue | null;
};

type RawDb = { $queryRaw: <T>(query: Prisma.Sql) => PromiseLike<T> };
type ResolverDb = Parameters<typeof resolveRequestUser>[0];

const roleJson = (alias: string) => Prisma.raw(`jsonb_build_object('id', ${alias}.id, 'name', ${alias}.name, 'permissions', ${alias}.permissions)`);

/**
 * Everything authentication needs about a person, read fresh on every request but in one query instead of five or more:
 * the account, the membership in the token's company (or the last-used one), the company's shops, the person's shop
 * grants and the company's role permissions. Nothing here is cached: a revoked session, a removed member or a changed
 * role takes effect on the next request. Reads across companies, so call it with system access.
 *
 * `db` answers resolveRequestUser from the same row, so the access rules stay in that one place.
 */
export async function loadAuthSnapshot(prisma: RawDb, userId: string, cid: string | null): Promise<{ user: SnapshotRow; db: ResolverDb } | null> {
  const [row] = await prisma.$queryRaw<SnapshotRow[]>(Prisma.sql`
    SELECT u.id, u.email, u.is_active AS "isActive", u.onboarding_required AS "onboardingRequired",
      u.onboarding_stage::text AS "onboardingStage", u.password_changed_at AS "passwordChangedAt",
      u.sessions_revoked_at AS "sessionsRevokedAt", ${roleJson('r')} AS role, c.id AS "companyId",
      CASE WHEN m.id IS NOT NULL THEN jsonb_build_object('status', m.status, 'defaultShopId', m.default_shop_id, 'isHr', m.is_hr, 'seesPay', m.sees_pay, 'ownEmployeeId', m.own_employee_id, 'workEndedAt', m.work_ended_at, 'sendsUntil', m.sends_until, 'role', ${roleJson('mr')}) END AS membership,
      (SELECT jsonb_agg(s.id) FROM shops s WHERE s.company_id = m.company_id) AS "shopIds",
      (SELECT jsonb_agg(jsonb_build_object('shopId', a.shop_id, 'role', CASE WHEN ar.id IS NOT NULL THEN ${roleJson('ar')} END))
        FROM user_shop_access a LEFT JOIN roles ar ON ar.id = a.role_id
        WHERE a.user_id = u.id AND a.company_id = m.company_id) AS "shopAccess",
      (SELECT value FROM system_settings WHERE key = ${rolePermissionsKey('')} || m.company_id::text) AS "roleOverrides"
    FROM users u
    JOIN roles r ON r.id = u.role_id
    LEFT JOIN LATERAL (SELECT COALESCE(${cid}::uuid, (
      SELECT company_id FROM company_memberships WHERE user_id = u.id AND status::text = ${MembershipStatus.ACTIVE}
      ORDER BY last_used_at DESC NULLS LAST, joined_at ASC LIMIT 1)) AS id) c ON true
    LEFT JOIN company_memberships m ON m.user_id = u.id AND m.company_id = c.id
    LEFT JOIN roles mr ON mr.id = m.role_id
    WHERE u.id = ${userId}::uuid`);
  if (!row) return null;
  const db = {
    companyMembership: {
      findFirst: async () => (row.companyId ? { companyId: row.companyId } : null),
      findUnique: async () => row.membership,
    },
    shop: { findMany: async () => (row.shopIds ?? []).map((id) => ({ id })) },
    userShopAccess: { findMany: async () => row.shopAccess ?? [] },
    systemSetting: { findUnique: async () => (row.roleOverrides === null ? null : { value: row.roleOverrides }) },
  };
  return { user: row, db: db as unknown as ResolverDb };
}

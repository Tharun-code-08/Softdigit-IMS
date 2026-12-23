import { Prisma, RoleName } from '@prisma/client';

type SqlDb = Pick<Prisma.TransactionClient, '$queryRaw'>;

/**
 * Sign-ins (LOGIN audit rows) of a company's users without its staff logins, so that "is this customer
 * active?" is about the people who use the product, not about everyone who checks in on a phone.
 * The role is the one the person holds in that company; someone without a membership row still counts.
 * Reads across companies: call it with system access.
 */
export function paidSignIns(db: SqlDb, opts: { since?: Date; companyIds?: string[] }): Promise<Array<{ companyId: string; createdAt: Date }>> {
  return db.$queryRaw(Prisma.sql`SELECT a.company_id AS "companyId", a.created_at AS "createdAt" ${fromPaidSignIns(opts)}`);
}

/** The latest such sign-in of each company. */
export async function lastPaidSignIns(db: SqlDb, opts: { since?: Date; companyIds?: string[] }): Promise<Map<string, Date>> {
  const rows = await db.$queryRaw<Array<{ companyId: string; lastAt: Date }>>(
    Prisma.sql`SELECT a.company_id AS "companyId", MAX(a.created_at) AS "lastAt" ${fromPaidSignIns(opts)} GROUP BY a.company_id`,
  );
  return new Map(rows.map((r) => [r.companyId, r.lastAt]));
}

function fromPaidSignIns({ since, companyIds }: { since?: Date; companyIds?: string[] }): Prisma.Sql {
  return Prisma.sql`FROM audit_logs a
    WHERE a.action = 'LOGIN' AND a.company_id IS NOT NULL
      ${since ? Prisma.sql`AND a.created_at >= ${since.toISOString()}::timestamptz` : Prisma.empty}
      ${companyIds ? Prisma.sql`AND a.company_id = ANY(${companyIds}::uuid[])` : Prisma.empty}
      AND NOT EXISTS (
        SELECT 1 FROM company_memberships m JOIN roles r ON r.id = m.role_id
        WHERE m.user_id = a.user_id AND m.company_id = a.company_id AND r.name = 'STAFF')`;
}

/** The same rule as a filter on the audit rows of one company. */
export function notStaffOf(companyId: string) {
  return { NOT: { user: { memberships: { some: { companyId, role: { name: RoleName.STAFF } } } } } } satisfies Prisma.AuditLogWhereInput;
}

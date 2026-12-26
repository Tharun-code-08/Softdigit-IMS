import { Prisma } from '@prisma/client';
import type { PrismaService } from '../../prisma/prisma.service';

export type LeaveDifference = { companyId: string; employeeId: string; typeId: string; day: string; ledger: number; halves: number };

/**
 * Where the ledger and the days of leave disagree: for each person, type and day the lines of leave must be half a day less for
 * each paid half. Called with system access. It repairs nothing: a person has to see why first.
 */
export function leaveDifferences(prisma: Pick<PrismaService, '$queryRaw'>, most: number): Promise<LeaveDifference[]> {
  return prisma.$queryRaw<LeaveDifference[]>(Prisma.sql`
    WITH ledger AS (
      SELECT company_id, employee_id, type_id, day, sum(days) AS days FROM hr_leave_lines WHERE kind IN ('TAKEN', 'RETURNED') GROUP BY 1, 2, 3, 4
    ), halves AS (
      SELECT d.company_id, d.employee_id, d.type_id, d.date AS day, -0.5 * count(*) AS days
      FROM hr_leave_days d JOIN hr_leave_types t ON t.id = d.type_id
      WHERE d.paid AND t.kind NOT IN ('UNPAID', 'MATERNITY') GROUP BY 1, 2, 3, 4
    )
    SELECT company_id AS "companyId", employee_id AS "employeeId", type_id AS "typeId", to_char(day, 'YYYY-MM-DD') AS day, COALESCE(l.days, 0)::float8 AS ledger, COALESCE(h.days, 0)::float8 AS halves
    FROM ledger l FULL JOIN halves h USING (company_id, employee_id, type_id, day)
    WHERE COALESCE(l.days, 0) <> COALESCE(h.days, 0)
    ORDER BY 1, 2, 4 LIMIT ${most}`);
}

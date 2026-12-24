import type { Prisma } from '@prisma/client';

type LockedEmployee = { name: string; userId: string | null; payHiddenAt: Date | null };

/** One change at a time to an employee's login and phones. Null when the employee is not of this company. */
export async function lockEmployee(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, employeeId: string): Promise<LockedEmployee | null> {
  const [employee] = await tx.$queryRaw<LockedEmployee[]>`
    SELECT name, user_id AS "userId", pay_hidden_at AS "payHiddenAt" FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  return employee ?? null;
}

/** A login that is no longer this employee's leaves no phone behind, so the next login starts with a first phone. */
export async function forgetPhones(tx: Pick<Prisma.TransactionClient, 'staffPhone'>, of: { companyId: string; employeeId: string; userId: string }): Promise<void> {
  const { companyId, employeeId, userId } = of;
  await tx.staffPhone.deleteMany({ where: { companyId, employeeId, userId } });
}

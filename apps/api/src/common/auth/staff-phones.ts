import { StaffPhoneState, type Prisma } from '@prisma/client';

type LockedEmployee = { id: string; name: string; userId: string | null; payHiddenAt: Date | null };

/** One change at a time to an employee's login and phones. Null when the employee is not of this company. */
export async function lockEmployee(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, employeeId: string): Promise<LockedEmployee | null> {
  const [employee] = await tx.$queryRaw<LockedEmployee[]>`
    SELECT id, name, user_id AS "userId", pay_hidden_at AS "payHiddenAt" FROM employees WHERE id = ${employeeId}::uuid AND company_id = ${companyId}::uuid FOR UPDATE`;
  return employee ?? null;
}

/**
 * The same for these people, or for everybody in the company, always in the same order. Whoever only names one of them, as a
 * manager or in a roster, does not wait: with FOR UPDATE each could wait for the other.
 */
export async function lockPeople(tx: Pick<Prisma.TransactionClient, '$queryRaw'>, companyId: string, employeeIds?: string[]): Promise<void> {
  if (employeeIds) await tx.$queryRaw`SELECT id FROM employees WHERE company_id = ${companyId}::uuid AND id = ANY(${employeeIds}::uuid[]) ORDER BY id FOR NO KEY UPDATE`;
  else await tx.$queryRaw`SELECT id FROM employees WHERE company_id = ${companyId}::uuid ORDER BY id FOR NO KEY UPDATE`;
}

/**
 * For a login that is no longer this employee's: the next one starts with a first phone. A phone that was signed out, or
 * that nobody has approved yet, stays known without being listed, so that it is never taken for one nobody has seen.
 */
export async function forgetPhones(tx: Pick<Prisma.TransactionClient, 'staffPhone'>, of: { companyId: string; employeeId: string; userId: string }): Promise<void> {
  const { companyId, employeeId, userId } = of;
  const theirs = { companyId, employeeId, userId };
  await tx.staffPhone.deleteMany({ where: { ...theirs, state: StaffPhoneState.APPROVED } });
  await tx.staffPhone.updateMany({ where: { ...theirs, forgottenAt: null }, data: { state: StaffPhoneState.REMOVED, forgottenAt: new Date() } });
}

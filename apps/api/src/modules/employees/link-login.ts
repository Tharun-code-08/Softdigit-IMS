import { ConflictException } from '@nestjs/common';
import type { Prisma } from '@prisma/client';
import { forgetPhones } from '../../common/auth/staff-phones';

/**
 * Links a login to an employee, in the caller's transaction. Never replaces another login, and never gives one login
 * two employees in a company. For joining the HR app; the employee form has its own check.
 */
export async function linkLogin(tx: Prisma.TransactionClient, link: { companyId: string; employeeId: string; userId: string }): Promise<void> {
  const { companyId, employeeId, userId } = link;
  const other = await tx.employee.findFirst({ where: { companyId, userId, id: { not: employeeId } }, select: { id: true } });
  if (other) throw new ConflictException('This login already belongs to another employee. Ask HR to check it.');
  const linked = await tx.employee.updateMany({
    where: { id: employeeId, companyId, OR: [{ userId: null }, { userId }] },
    data: { userId },
  });
  if (!linked.count) throw new ConflictException('This employee already has another login. Ask HR to check it.');
}

/** Takes away a login that is no longer this employee's, with its phones, so they (or the login) can be linked again. */
export async function unlinkLogin(tx: Prisma.TransactionClient, link: { companyId: string; employeeId: string; userId: string }): Promise<void> {
  await tx.employee.updateMany({ where: { id: link.employeeId, companyId: link.companyId, userId: link.userId }, data: { userId: null } });
  await forgetPhones(tx, link);
}

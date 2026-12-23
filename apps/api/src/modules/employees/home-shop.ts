import type { Prisma } from '@prisma/client';

type Belongs = { id: string; companyId: string; shopId: string | null };

/**
 * Keeps from which day on an employee belongs to a shop, so that moving them does not change past days. For every change
 * of `shopId`, in the transaction of the change, with the employee locked. `before` is the shop they had until now, for
 * somebody without any line: an older server saved them.
 */
export async function keepHomeShop(tx: Pick<Prisma.TransactionClient, 'hrHomeShop'>, { id: employeeId, companyId, shopId }: Belongs, before: string | null, today: Date): Promise<void> {
  const newest = await tx.hrHomeShop.findFirst({ where: { companyId, employeeId }, orderBy: { validFrom: { sort: 'desc', nulls: 'last' } }, select: { shopId: true } });
  if (!newest) await startHomeShop(tx, { id: employeeId, companyId, shopId: before });
  // Compared with the line and not with the record: an older server may have moved them without writing one.
  if ((newest ? newest.shopId : before) === shopId) return;
  // Moved twice on one day: one line. A later line is there only when the company went to a time zone further west.
  await tx.hrHomeShop.deleteMany({ where: { companyId, employeeId, validFrom: { gte: today } } });
  await tx.hrHomeShop.create({ data: { companyId, employeeId, shopId, validFrom: today } });
}

/** The first line of an employee, which holds from any day. */
export async function startHomeShop(tx: Pick<Prisma.TransactionClient, 'hrHomeShop'>, { id: employeeId, companyId, shopId }: Belongs): Promise<void> {
  await tx.hrHomeShop.create({ data: { companyId, employeeId, shopId, validFrom: null } });
}

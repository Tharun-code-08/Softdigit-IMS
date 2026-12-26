import type { Prisma } from '@prisma/client';

/** The shop whose branding a payslip has: the default shop of the payroll, else the first one. All payslips of a company look the same. */
export async function firstPayrollShop(db: Pick<Prisma.TransactionClient, 'hrPayroll' | 'shop'>, companyId: string): Promise<string | null> {
  const payroll = await db.hrPayroll.findUnique({ where: { companyId }, select: { defaultShopId: true } });
  if (payroll?.defaultShopId) return payroll.defaultShopId;
  return (await db.shop.findFirst({ where: { companyId }, orderBy: [{ isActive: 'desc' }, { createdAt: 'asc' }, { id: 'asc' }], select: { id: true } }))?.id ?? null;
}

import type { Prisma } from '@prisma/client';
import { FINISHED } from './month/finished';
import { payMonth } from './month-pay';
import { RUN_OF_A_MONTH } from './run-method';

/** The months whose run of the new payroll is past the draft, the oldest first. `ownerOnly`: the runs of the Owner's in place of those of HR. */
export async function finishedMonths(db: Pick<Prisma.TransactionClient, 'payrollRun'>, companyId: string, ownerOnly = false): Promise<Date[]> {
  const runs = await db.payrollRun.findMany({
    where: { companyId, ...RUN_OF_A_MONTH, ownerOnly, ...FINISHED }, orderBy: [{ periodYear: 'asc' }, { periodMonth: 'asc' }], select: { periodYear: true, periodMonth: true },
  });
  return runs.map(({ periodYear, periodMonth }) => payMonth(periodYear, periodMonth).start);
}

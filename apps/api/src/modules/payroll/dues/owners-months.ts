import type { Prisma } from '@prisma/client';
import type { LineDetail } from '../month/month-lines';
import { payMonth } from '../month-pay';
import { monthText } from '../pay-months';

/**
 * The salary months of which a run of the Owner's pays something, such as 2027-01, whatever became of the run. What is paid in it stays
 * the Owner's, also when the person is shown again: a sum of everybody, less what others see, would tell it.
 */
export async function ownersMonths(db: Prisma.TransactionClient, companyId: string): Promise<ReadonlySet<string>> {
  const owners = { companyId, ownerOnly: true };
  const [runs, rows, missed] = await Promise.all([
    db.payrollRun.findMany({ where: owners, select: { periodYear: true, periodMonth: true } }),
    db.payslipStatutory.findMany({ where: { companyId, payslip: { run: owners } }, distinct: ['month'], select: { month: true } }),
    db.payslipLine.findMany({ where: { kind: 'PF_MISSED', payslip: { run: owners } }, select: { detail: true } }),
  ]);
  return new Set([
    ...runs.map(({ periodYear, periodMonth }) => monthText(payMonth(periodYear, periodMonth).start)), ...rows.map(({ month }) => monthText(month)),
    ...missed.flatMap(({ detail: stored }) => {
      const detail = stored as LineDetail | null;
      return detail?.of === 'PF_MISSED' ? [detail.month] : [];
    }),
  ]);
}

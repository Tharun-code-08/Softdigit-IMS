import { Prisma } from '@prisma/client';

/** The totals of a run, and the part of them that only the Owner may see. No database here. */
type RunTotals = { grossTotal: Prisma.Decimal; deductionsTotal: Prisma.Decimal; netTotal: Prisma.Decimal; employeeCount: number };
export type HiddenInRun = Omit<RunTotals, 'netTotal'>;

/** The part of a run's totals that belongs to hidden people. Somebody can have several payslips. */
export function addUpHidden(payslips: { employeeId: string; employee: { payHiddenAt: Date | null }; lines: { type: string; amount: Prisma.Decimal }[] }[]): HiddenInRun {
  const hidden = payslips.filter(({ employee }) => employee.payHiddenAt !== null);
  const sumOf = (type: string) => hidden.flatMap(({ lines }) => lines).filter((line) => line.type === type).reduce((sum, line) => sum.plus(line.amount), new Prisma.Decimal(0));
  return { grossTotal: sumOf('EARNING'), deductionsTotal: sumOf('DEDUCTION'), employeeCount: new Set(hidden.map(({ employeeId }) => employeeId)).size };
}

/** The totals as everybody but the Owner may see them: a total with hidden pay in it, less the payslips, is that pay. */
export function withoutHidden(run: RunTotals, hidden: HiddenInRun | undefined): RunTotals {
  const { grossTotal, deductionsTotal, netTotal, employeeCount } = run;
  if (!hidden) return { grossTotal, deductionsTotal, netTotal, employeeCount };
  const [gross, deductions] = [grossTotal.minus(hidden.grossTotal), deductionsTotal.minus(hidden.deductionsTotal)];
  return { grossTotal: gross, deductionsTotal: deductions, netTotal: gross.minus(deductions), employeeCount: employeeCount - hidden.employeeCount };
}

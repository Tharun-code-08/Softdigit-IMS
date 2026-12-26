import { Prisma } from '@prisma/client';
import { addUpHidden, withoutHidden } from './run-totals';

const payslip = (employeeId: string, isHidden: boolean, gross: number, deductions: number) => ({
  employeeId, employee: { payHiddenAt: isHidden ? new Date('2027-01-05') : null },
  lines: [{ type: 'EARNING', amount: new Prisma.Decimal(gross) }, { type: 'DEDUCTION', amount: new Prisma.Decimal(deductions) }],
});

it('two payslips of one person count once among the people, and both among the amounts', () => {
  const hidden = addUpHidden([payslip('asha', false, 18_000, 2_295), payslip('farid', true, 40_000, 3_000), payslip('farid', true, 4_000, 480)]);
  expect(hidden).toEqual({ grossTotal: new Prisma.Decimal(44_000), deductionsTotal: new Prisma.Decimal(3_480), employeeCount: 1 });
  const run = { grossTotal: new Prisma.Decimal(62_000), deductionsTotal: new Prisma.Decimal(5_775), netTotal: new Prisma.Decimal(56_225), employeeCount: 2 };
  expect(withoutHidden(run, hidden)).toEqual({ grossTotal: new Prisma.Decimal(18_000), deductionsTotal: new Prisma.Decimal(2_295), netTotal: new Prisma.Decimal(15_705), employeeCount: 1 });
});

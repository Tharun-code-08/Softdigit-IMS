import { BadRequestException, ForbiddenException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import type { RequestUser } from '../../common/types/request-user';
import { PayrollService } from './payroll.service';

// Payroll: a run opens per month, payslips build from each employee's effective pay lines
// (the latest row per component wins), and the money states need the books' permissions.

const D = (value: string) => new Prisma.Decimal(value);

function setup(permissions: string[]) {
  const prisma: Record<string, jest.Mock & any> = {
    salaryComponent: {
      findMany: jest.fn().mockResolvedValue([]),
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue({ id: 'c1', companyId: 'co-1', code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false, isActive: true }),
      create: jest.fn(async ({ data }: { data: { code: string; name: string } }) => ({ id: 'comp-2', ...data })),
      update: jest.fn(async () => ({ id: 'c1' })),
    },
    employee: {
      findUnique: jest.fn(async ({ where }: { where: { id: string } }) => ({ id: where.id, companyId: 'co-1', name: 'Asha', status: 'ACTIVE' })),
      findMany: jest.fn().mockResolvedValue([
        { id: 'e1', name: 'Asha', employeeCode: 'EMP-1' },
        { id: 'e2', name: 'No structure', employeeCode: 'EMP-2' },
      ]),
    },
    employeeSalaryStructureLine: {
      findFirst: jest.fn().mockResolvedValue(null),
      findUnique: jest.fn().mockResolvedValue(null),
      findMany: jest.fn(async ({ where }: { where: { employeeId: { in: string[] } } }) =>
        where.employeeId.in.includes('e1')
          ? [
              // Newest first: the 5,000 basic takes over the 4,000 from January.
              { employeeId: 'e1', componentId: 'c-basic', amount: D('5000'), effectiveFrom: new Date('2027-05-01'), component: { code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false } },
              { employeeId: 'e1', componentId: 'c-basic', amount: D('4000'), effectiveFrom: new Date('2027-01-01'), component: { code: 'BASIC', name: 'Basic pay', type: 'EARNING', isStatutory: false } },
              { employeeId: 'e1', componentId: 'c-hra', amount: D('2000'), effectiveFrom: new Date('2027-01-01'), component: { code: 'HRA', name: 'House allowance', type: 'EARNING', isStatutory: false } },
              { employeeId: 'e1', componentId: 'c-pf', amount: D('600'), effectiveFrom: new Date('2027-01-01'), component: { code: 'PF', name: 'Provident fund', type: 'DEDUCTION', isStatutory: true } },
            ]
          : []),
      update: jest.fn(),
      create: jest.fn(async ({ data }: { data: { amount: Prisma.Decimal } }) => ({ id: 'line-new', ...data })),
    },
    payrollRun: {
      findUnique: jest.fn().mockResolvedValue(null),
      findFirst: jest.fn().mockResolvedValue(null),
      create: jest.fn(async ({ data }: { data: { periodYear: number; periodMonth: number } }) => ({ id: 'run-9', ...data, status: 'DRAFT' })),
      update: jest.fn(async ({ data }: { data: Record<string, unknown> }) => ({ id: 'run-9', periodYear: 2027, periodMonth: 5, ...data })),
    },
    payslip: {
      findUnique: jest.fn().mockResolvedValue(null),
      upsert: jest.fn().mockResolvedValue({ id: 'ps-1' }),
      findMany: jest.fn().mockResolvedValue([
        { gross: D('7000'), deductions: D('600'), net: D('6400') },
      ]),
    },
    payslipLine: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      findMany: jest.fn().mockResolvedValue([]),
      findUnique: jest.fn().mockResolvedValue(null),
      create: jest.fn().mockResolvedValue({ id: 'line-9', name: 'Loan recovery', type: 'DEDUCTION', amount: D('500') }),
    },
  };
  // runSerializableTxWithRetry runs `work` inside $transaction; hand it the same mock object.
  (prisma as Record<string, unknown>).$transaction = jest.fn(async (work: (tx: unknown) => Promise<unknown>) => work(prisma));
  const draftRun = { id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'DRAFT', employeeCount: 1, netTotal: D('6400') };
  const audit = { logTenant: jest.fn() };
  const svc = new PayrollService(prisma as never, audit as never);
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.OWNER, permissions } as RequestUser;
  return { svc, prisma, audit, user, draftRun };
}

describe('payroll runs', () => {
  it('one run per month: a second one for the same period is refused', async () => {
    const { svc, prisma, user } = setup(['employee:write']);
    prisma.payrollRun.findUnique.mockResolvedValueOnce({ id: 'run-9', companyId: 'co-1' });
    await expect(svc.createRun(user, { periodYear: 2027, periodMonth: 5 })).rejects.toThrow(/already has a payroll run/);
  });

  it('builds a payslip from the latest pay lines and skips staff without a structure', async () => {
    const { svc, prisma, user } = setup(['employee:write']);
    prisma.payrollRun.findUnique.mockResolvedValue({
      id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'DRAFT', employeeCount: 1,
    });
    const result = await svc.generate(user, 'run-9');
    expect(result.created).toBe(1);
    expect(result.skippedWithoutStructure).toBe(1);
    expect(result.netTotal).toBe('6400.00');
  });

  it('needs the payslips generated before a draft can be sent for review', async () => {
    const { svc, prisma, user } = setup(['employee:write']);
    prisma.payrollRun.findUnique.mockResolvedValueOnce({
      id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'DRAFT', employeeCount: 0,
    });
    await expect(svc.review(user, 'run-9')).rejects.toBeInstanceOf(BadRequestException);
  });

  it('approves a reviewed run only with the books approver permission', async () => {
    const { svc, prisma, user } = setup(['employee:write', 'accounting:approve']);
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'REVIEW', netTotal: D('6400') });
    const approved = await svc.approve(user, 'run-9');
    expect(approved.status).toBe('APPROVED');

    const { svc: withoutApprove, prisma: p2 } = setup(['employee:write']);
    p2.payrollRun.findUnique.mockResolvedValue({ id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'REVIEW' });
    await expect(withoutApprove.approve({ ...user, permissions: ['employee:write'] } as RequestUser, 'run-9')).rejects.toBeInstanceOf(ForbiddenException);

    const { svc: fromDraft, prisma: p3 } = setup(['employee:write', 'accounting:approve']);
    p3.payrollRun.findUnique.mockResolvedValue({ id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'DRAFT' });
    await expect(fromDraft.approve(user, 'run-9')).rejects.toThrow(/review/);
  });

  it('pays an approved run only with the books poster permission and a reference', async () => {
    const { svc, prisma, user } = setup(['employee:write', 'accounting:post']);
    prisma.payrollRun.findUnique.mockResolvedValue({ id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'APPROVED', netTotal: D('6400') });
    await expect(svc.pay(user, 'run-9', { paymentReference: '' })).rejects.toThrow(/reference/);
    const paid = await svc.pay(user, 'run-9', { paymentReference: 'BANK-991' });
    expect(paid.paymentReference).toBe('BANK-991');

    const { svc: fromDraft, prisma: p4 } = setup(['employee:write', 'accounting:post']);
    p4.payrollRun.findUnique.mockResolvedValue({ id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status: 'DRAFT' });
    await expect(fromDraft.pay(user, 'run-9', { paymentReference: 'BANK-991' })).rejects.toThrow(/Approve the run/);
  });
});

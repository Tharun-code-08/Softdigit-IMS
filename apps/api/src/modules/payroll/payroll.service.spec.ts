import { BadRequestException } from '@nestjs/common';
import { Prisma, RoleName } from '@prisma/client';
import { payrollPortStub } from '../../common/ledger-port/payroll-port.testing';
import { PayrollBooks } from './books/payroll-books.service';
import type { RequestUser } from '../../common/types/request-user';
import { HrOffice } from '../../common/auth/hr-office.service';
import { parseDay } from './pay-lines';
import { PayrollService } from './payroll.service';

// Payroll: a run opens per month, payslips are built from the pay lines.
// Who may do it is checked by the route (test/hr-privacy.e2e-spec.ts). The numbers themselves are covered by pay-lines, month-pay and run-staff specs, and the stored totals
// by test/hr-payroll.e2e-spec.ts on a real database.

const D = (value: string) => new Prisma.Decimal(value);

const employee = (id: string, over = {}) => ({
  id, name: id, employeeCode: id, status: 'ACTIVE', isActive: true, payType: 'MONTHLY', joiningDate: null, exitDate: null, payHiddenAt: null, ...over,
});
/** Whose pay it is, for somebody else than the person asking. */
const SOMEBODY = { id: 'e1', userId: null as string | null, payHiddenAt: null as Date | null };
const payLine = (employeeId: string, componentId: string, amount: string, type = 'EARNING') => ({
  employeeId, componentId, amount: D(amount), payType: 'MONTHLY', effectiveFrom: parseDay('2027-01-01'), effectiveTo: null, endReason: null,
  component: { name: componentId, type },
});

const builtPayslip = {
  employeeId: 'e1',
  lines: [
    { componentId: 'pf', name: 'pf', type: 'DEDUCTION', amount: D('600'), isManual: false },
    { componentId: 'basic', name: 'basic', type: 'EARNING', amount: D('7000'), isManual: false },
    // Typed by hand; the second one by the release before, which marked nothing.
    { componentId: 'basic', name: 'basic', type: 'EARNING', amount: D('50'), isManual: true },
    { componentId: null, name: 'Advance', type: 'DEDUCTION', amount: D('10'), isManual: false },
  ],
};

/**
 * The transaction client and the base client are two different objects, as in production. The base client has only
 * what is read outside a transaction, so a write or a total made through it fails the test.
 */
function setup({ status = 'DRAFT', permissions = ['payroll:read', 'payroll:manage'], hrIsOn = false } = {}) {
  const run = { id: 'run-9', companyId: 'co-1', periodYear: 2027, periodMonth: 5, status, netTotal: D('6400'), reviewedAt: new Date('2027-06-01T05:00:00.123Z') };
  const tx = {
    // The lock on the row of the run.
    $queryRaw: jest.fn(),
    $executeRaw: jest.fn().mockResolvedValue(1),
    hrHistory: { create: jest.fn() },
    hrPayroll: { findUnique: jest.fn().mockResolvedValue(null) },
    hrPayChange: { findFirst: jest.fn().mockResolvedValue(null), findMany: jest.fn().mockResolvedValue([]), create: jest.fn() },
    salaryComponent: {
      findUnique: jest.fn().mockResolvedValue({ id: 'c1', companyId: 'co-1', code: 'HRA', name: 'House allowance', type: 'EARNING', isActive: true }),
      update: jest.fn(async ({ data }) => ({ id: 'c1', name: 'House allowance', ...data })),
      findFirst: jest.fn(),
      create: jest.fn(async ({ data }) => ({ id: 'c1', ...data })),
    },
    employee: {
      findUnique: jest.fn().mockResolvedValue({ ...SOMEBODY, companyId: 'co-1', payType: 'MONTHLY' }),
      findMany: jest.fn().mockResolvedValue([employee('e1'), employee('e2')]),
    },
    employeeSalaryStructureLine: {
      findMany: jest.fn().mockResolvedValue([payLine('e1', 'basic', '7000'), payLine('e1', 'pf', '600', 'DEDUCTION')]),
      findUnique: jest.fn(),
      findUniqueOrThrow: jest.fn(),
      aggregate: jest.fn().mockResolvedValue({ _max: { createdAt: null } }),
      updateMany: jest.fn(),
      create: jest.fn().mockResolvedValue({ id: 'l1' }),
    },
    payrollRun: {
      findFirst: jest.fn(),
      create: jest.fn(),
      findUnique: jest.fn(async () => ({ ...run })),
      findUniqueOrThrow: jest.fn(async () => ({ ...run })),
      updateMany: jest.fn(async ({ where, data }) => {
        if (where.status !== run.status) return { count: 0 };
        Object.assign(run, data);
        return { count: 1 };
      }),
    },
    payslip: {
      // Generate asks which payslips exist; review asks for their calculated lines, here the ones Generate would build.
      // Every step of a run asks for hidden people's payslips, and there are none. The totals ask who is in the run.
      findMany: jest.fn(async ({ where, select }: { where: { employee?: unknown; NOT?: unknown }; select: { lines?: unknown } }) =>
        (where.NOT ? [{ employeeId: 'e1' }] : select.lines && !where.employee ? [builtPayslip] : [])),
      findUnique: jest.fn(async () => ({ companyId: 'co-1', runId: run.id, employee: SOMEBODY, run: { status: run.status } })),
      deleteMany: jest.fn(),
      createMany: jest.fn(),
    },
    payslipLine: {
      deleteMany: jest.fn(),
      createMany: jest.fn(),
      delete: jest.fn(),
      findUnique: jest.fn(),
      create: jest.fn(async ({ data }) => ({ id: 'line-9', ...data })),
      groupBy: jest.fn().mockResolvedValue([
        { type: 'EARNING', _sum: { amount: D('7000') } },
        { type: 'DEDUCTION', _sum: { amount: D('600') } },
      ]),
    },
  };
  const prisma = {
    $transaction: jest.fn(async (work: (client: typeof tx) => Promise<unknown>) => work(tx)),
    tenantRegionalSettings: { findUnique: jest.fn().mockResolvedValue({ timeZone: 'Asia/Kolkata' }) },
    payrollRun: { findUnique: jest.fn() },
    hrCompanyRule: { findMany: jest.fn().mockResolvedValue([]) },
  };
  const audit = { logTenant: jest.fn(), logRequired: jest.fn() };
  const svc = new PayrollService(prisma as never, audit as never, new HrOffice({ isEnabled: async () => hrIsOn } as never), new PayrollBooks(payrollPortStub()));
  const user = { id: 'u1', companyId: 'co-1', shopId: 's1', role: RoleName.OWNER, permissions } as RequestUser;
  return { svc, prisma, tx, audit, user, run };
}

const code = (expected: string) => expect.objectContaining({ status: 409, response: expect.objectContaining({ code: expected }) });

describe('payroll runs', () => {
  it('one run per month: a second one for the same period is refused', async () => {
    const { svc, tx, user } = setup();
    tx.payrollRun.findFirst.mockResolvedValueOnce({ id: 'run-9' });
    await expect(svc.createRun(user, { periodYear: 2027, periodMonth: 5 })).rejects.toThrow(/already has a payroll run/);
  });

  it('names the run that somebody else made at the same moment', async () => {
    const { svc, tx, user } = setup();
    tx.payrollRun.create.mockRejectedValueOnce(new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' }));
    tx.payrollRun.findFirst.mockResolvedValueOnce(null).mockResolvedValueOnce({ id: 'run-9' });
    await expect(svc.createRun(user, { periodYear: 2027, periodMonth: 5 })).rejects.toThrow(/already has a payroll run/);
    expect(tx.payrollRun.create).toHaveBeenCalledTimes(1);
  });

  it('builds payslips in the transaction and says who is left out', async () => {
    const { svc, tx, user, run } = setup();
    const result = await svc.generate(user, 'run-9');
    expect(result).toEqual({
      created: 1,
      removed: [],
      notCalculated: [{ employeeId: 'e2', name: 'e2', employeeCode: 'e2', reason: 'NO_PAY_LINES' }],
      payGaps: [],
      ownerOnlyCount: 0,
      grossTotal: '7000.00', deductionsTotal: '600.00', netTotal: '6400.00', employeeCount: 1,
    });
    expect(run).toMatchObject({ employeeCount: 1 });
    expect(tx.payslip.createMany).toHaveBeenCalledWith({ data: [expect.objectContaining({ employeeId: 'e1', forYear: 2027, forMonth: 5 })] });
    expect(tx.payslipLine.deleteMany).toHaveBeenCalledWith({ where: { payslip: { runId: 'run-9' }, isManual: false, componentId: { not: null } } });
  });

  it.each(['REVIEW', 'APPROVED', 'PAID'])('changes nothing once the run is %s', async (status) => {
    const { svc, tx, user } = setup({ status });
    tx.payslipLine.findUnique.mockResolvedValue({ isManual: true, payslipId: 'p1', payslip: { companyId: 'co-1', runId: 'run-9', employee: SOMEBODY, run: { status } } });
    await expect(svc.generate(user, 'run-9')).rejects.toEqual(code('RUN_STATUS_CHANGED'));
    await expect(svc.addPayslipLine(user, 'p1', { name: 'Advance', amount: 5 })).rejects.toEqual(code('RUN_STATUS_CHANGED'));
    await expect(svc.removePayslipLine(user, 'line-1')).rejects.toEqual(code('RUN_STATUS_CHANGED'));
    expect(tx.payslipLine.deleteMany).not.toHaveBeenCalled();
    expect(tx.payslipLine.create).not.toHaveBeenCalled();
    expect(tx.payslipLine.delete).not.toHaveBeenCalled();
  });

  it('a typed line needs an active component or a name', async () => {
    const { svc, tx, user } = setup();
    await expect(svc.addPayslipLine(user, 'p1', { amount: 5 })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addPayslipLine(user, 'p1', { amount: 5, name: '  ' })).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.addPayslipLine(user, 'p1', { amount: 5, componentId: 'c1' })).resolves.toMatchObject({ name: 'House allowance', type: 'EARNING', isManual: true });
    await expect(svc.addPayslipLine(user, 'p1', { amount: 5, name: ' Advance ' })).resolves.toMatchObject({ name: 'Advance', type: 'DEDUCTION', componentId: null });
    tx.salaryComponent.findUnique.mockResolvedValue({ id: 'c1', companyId: 'co-1', name: 'House allowance', isActive: false });
    await expect(svc.addPayslipLine(user, 'p1', { amount: 5, componentId: 'c1' })).rejects.toThrow(/switched off/);
  });

  it('refuses to remove a calculated line', async () => {
    const { svc, tx, user } = setup();
    const line = { isManual: false, componentId: 'basic', amount: D('5'), payslipId: 'p1', payslip: { companyId: 'co-1', runId: 'run-9', employee: SOMEBODY, run: { status: 'DRAFT' } } };
    tx.payslipLine.findUnique.mockResolvedValue(line);
    await expect(svc.removePayslipLine(user, 'line-1')).rejects.toThrow(/comes from the employee's pay/);
    expect(tx.payslipLine.delete).not.toHaveBeenCalled();
    // Generate always stores a component, so this one was typed.
    tx.payslipLine.findUnique.mockResolvedValue({ ...line, componentId: null });
    await expect(svc.removePayslipLine(user, 'line-1')).resolves.toEqual({ removed: true });
  });

  it('review needs payslips, and a yes by name for everybody who is not calculated', async () => {
    const { svc, tx, user, run } = setup();
    tx.payslip.findMany.mockResolvedValueOnce([]);
    await expect(svc.review(user, 'run-9')).rejects.toBeInstanceOf(BadRequestException);
    await expect(svc.review(user, 'run-9')).rejects.toMatchObject({
      response: { code: 'STAFF_NOT_CALCULATED', details: { notCalculated: [expect.objectContaining({ employeeId: 'e2' })] } },
    });
    await expect(svc.review(user, 'run-9', { confirmedEmployeeIds: ['e7'] })).rejects.toEqual(code('STAFF_NOT_CALCULATED'));
    expect(run.status).toBe('DRAFT');
    await svc.review(user, 'run-9', { confirmedEmployeeIds: ['e2', 'e7'] });
    expect(run).toMatchObject({ status: 'REVIEW', reviewedById: 'u1', notCalculated: [{ employeeId: 'e2', reason: 'NO_PAY_LINES' }] });
  });

  it('review refuses payslips that no longer match staff and pay', async () => {
    const { svc, tx, user, run } = setup();
    const review = () => svc.review(user, 'run-9', { confirmedEmployeeIds: ['e2'] });
    // Somebody is in it, and none of the lines is there any more.
    tx.payslip.findMany.mockResolvedValueOnce([{ employeeId: 'e1' }]).mockResolvedValueOnce([]);
    await expect(review()).rejects.toEqual(code('RUN_OUT_OF_DATE'));
    tx.employeeSalaryStructureLine.findMany.mockResolvedValueOnce([payLine('e1', 'basic', '7500'), payLine('e1', 'pf', '600', 'DEDUCTION')]);
    await expect(review()).rejects.toEqual(code('RUN_OUT_OF_DATE'));
    expect(run.status).toBe('DRAFT');
  });

  it('approves only a reviewed run, with the total that was shown', async () => {
    const { svc, user, run, tx } = setup({ status: 'REVIEW' });
    await expect(svc.approve(user, 'run-9', { expectedNetTotal: '6399.99' })).rejects.toEqual(code('RUN_TOTAL_CHANGED'));
    tx.payslipLine.groupBy.mockResolvedValueOnce([{ type: 'EARNING', _sum: { amount: D('7000') } }]);
    await expect(svc.approve(user, 'run-9', { expectedNetTotal: '6400' })).rejects.toEqual(code('RUN_TOTAL_CHANGED'));
    expect(run.status).toBe('REVIEW');
    await svc.approve(user, 'run-9', { expectedNetTotal: '6400' });
    expect(run.status).toBe('APPROVED');
    await expect(svc.approve(user, 'run-9', { expectedNetTotal: '6400' })).rejects.toEqual(code('RUN_STATUS_CHANGED'));
  });

  it('approves a run for which something changed since its review only when the approver says that they know it', async () => {
    const { svc, user, run, tx } = setup({ status: 'REVIEW' });
    tx.employeeSalaryStructureLine.findMany.mockResolvedValue([payLine('e1', 'basic', '7500'), payLine('e1', 'pf', '600', 'DEDUCTION')]);
    const refused = svc.approve(user, 'run-9', { expectedNetTotal: '6400' });
    await expect(refused).rejects.toEqual(code('CHANGED_SINCE_REVIEW'));
    await expect(refused).rejects.toThrow(/send the run back to draft and build the payslips again/);
    expect(run.status).toBe('REVIEW');
    expect(tx.hrHistory.create).not.toHaveBeenCalled();
    await svc.approve(user, 'run-9', { expectedNetTotal: '6400', knowsOutOfDate: true });
    expect(run.status).toBe('APPROVED');
    expect(tx.hrHistory.create.mock.calls[0][0].data.changes).toContainEqual({ field: 'outOfDate', to: 'true' });
  });

  it('loses the race when the status changes between the read and the save', async () => {
    const { svc, tx, user } = setup({ status: 'REVIEW' });
    tx.payrollRun.updateMany.mockResolvedValueOnce({ count: 0 });
    await expect(svc.approve(user, 'run-9', { expectedNetTotal: '6400' })).rejects.toEqual(code('RUN_STATUS_CHANGED'));
  });

  it('goes back to draft from review and from approved, never once paid', async () => {
    const reason = { reason: 'Wrong month' };
    const inReview = setup({ status: 'REVIEW' });
    await inReview.svc.returnToDraft(inReview.user, 'run-9', reason);
    expect(inReview.run).toMatchObject({ status: 'DRAFT', reviewedById: null, approvedById: null, returnedById: 'u1', returnReason: 'Wrong month', notCalculated: Prisma.DbNull });
    await expect(inReview.svc.returnToDraft(inReview.user, 'run-9', reason)).rejects.toEqual(code('RUN_STATUS_CHANGED'));

    const approved = setup({ status: 'APPROVED' });
    await approved.svc.returnToDraft(approved.user, 'run-9', reason);
    expect(approved.run.status).toBe('DRAFT');

    const paid = setup({ status: 'PAID' });
    await expect(paid.svc.returnToDraft(paid.user, 'run-9', reason)).rejects.toEqual(code('RUN_STATUS_CHANGED'));
  });

  it('pays an approved run with a reference and a date up to today in the company calendar', async () => {
    // 20:00 UTC on 31 May is already 1 June in India.
    jest.useFakeTimers({ now: new Date('2027-05-31T20:00:00Z'), doNotFake: ['nextTick', 'setImmediate'] });
    try {
      const { svc, user, run } = setup({ status: 'APPROVED' });
      const pay = (paymentReference: string, paymentDate: string, expectedNetTotal = '6400.00') =>
        svc.pay(user, 'run-9', { paymentReference, paymentDate, expectedNetTotal });
      await expect(pay(' ', '2027-05-31')).rejects.toThrow(/reference/);
      await expect(pay('B-1', '2027-06-02')).rejects.toThrow(/after today/);
      await expect(pay('B-1', '2027-06-01', '6399.00')).rejects.toEqual(code('RUN_TOTAL_CHANGED'));
      expect(run.status).toBe('APPROVED');
      await pay('B-1', '2027-06-01');
      expect(run).toMatchObject({ status: 'PAID', paymentReference: 'B-1', paymentDate: parseDay('2027-06-01') });
      await expect(pay('B-1', '2027-06-01')).rejects.toEqual(code('RUN_STATUS_CHANGED'));
    } finally {
      jest.useRealTimers();
    }
  });

  it('writes no amount to the audit log', async () => {
    const { svc, tx, audit, user } = setup();
    tx.employeeSalaryStructureLine.findUniqueOrThrow.mockResolvedValue({ ...payLine('e1', 'c1', '43210.00'), id: 'l1', component: { code: 'HRA' } });
    tx.employeeSalaryStructureLine.findMany.mockResolvedValueOnce([]);
    await svc.addStructureLine(user, 'e1', { componentId: 'c1', amount: 43210 });
    await svc.addPayslipLine(user, 'p1', { name: 'Advance', amount: 43210 });
    await svc.generate(user, 'run-9');
    await svc.review(user, 'run-9', { confirmedEmployeeIds: ['e2'] });
    await svc.approve(user, 'run-9', { expectedNetTotal: '6400' });
    await svc.pay(user, 'run-9', { paymentReference: 'B-1', paymentDate: '2020-01-01', expectedNetTotal: '6400' });
    const strict = audit.logRequired.mock.calls.map(([entry]) => entry);
    expect(strict.map((entry) => entry.entityType)).toEqual(['EMPLOYEE_SALARY', 'PAYROLL_RUN', 'PAYROLL_RUN_PAID']);
    expect(audit.logTenant).toHaveBeenCalledTimes(3);
    expect(JSON.stringify([strict, audit.logTenant.mock.calls.map(([, entry]) => entry)])).not.toMatch(/43210|6400|7000|amount|total/i);
  });
});

describe('a new pay part', () => {
  const hra = { code: ' hra ', name: ' House rent ', type: 'EARNING' } as const;

  it('is stored with its kind, and with its line in the history in the same transaction', async () => {
    const { svc, tx, user } = setup({ hrIsOn: true });
    await svc.createComponent(user, { ...hra, kind: 'HOUSE_RENT' });
    expect(tx.salaryComponent.create.mock.calls[0][0].data).toMatchObject({ companyId: 'co-1', code: 'HRA', name: 'House rent', type: 'EARNING', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' });
    expect(tx.hrHistory.create.mock.calls[0][0].data).toMatchObject({
      action: 'PAY_PART_ADDED',
      changes: [{ field: 'component', to: 'HRA' }, { field: 'name', to: 'House rent' }, { field: 'type', to: 'EARNING' }, { field: 'kind', to: 'HOUSE_RENT' }, { field: 'wageGroup', to: 'ALLOWANCE' }],
    });
  });

  it('is stored as before for a company without the new payroll, which knows no kinds', async () => {
    const { svc, tx, user } = setup();
    await svc.createComponent(user, hra);
    expect(tx.salaryComponent.create.mock.calls[0][0].data).toMatchObject({ code: 'HRA', kind: null, wageGroup: null });
    const refusal = expect.objectContaining({ status: 403, response: expect.objectContaining({ code: 'PAYROLL_OFF' }) });
    for (const sent of [{ kind: 'HOUSE_RENT' }, { wageGroup: 'FULL' }] as const) {
      await expect(svc.createComponent(user, { ...hra, ...sent })).rejects.toEqual(refusal);
      await expect(svc.updateComponent(user, 'c1', sent)).rejects.toEqual(refusal);
    }
    expect(tx.hrHistory.create).not.toHaveBeenCalled();
  });
});

describe('switching a component off', () => {
  const entry = (id: string, employeeId: string, from: string, over = {}) => ({
    id, employeeId, effectiveFrom: parseDay(from), createdAt: new Date('2026-01-01T06:00:00Z'), endedOn: null, endedAt: null, voidedAt: null,
    effectiveTo: null, endReason: null, employee: SOMEBODY, ...over,
  });

  it('asks for a last day while staff still have it, and for a yes when lines start after that day', async () => {
    const { svc, tx, user } = setup();
    const lines = [entry('l1', 'e1', '2027-01-01'), entry('l2', 'e1', '2099-01-01'), entry('l3', 'e2', '2099-01-01')];
    tx.employeeSalaryStructureLine.findMany.mockResolvedValue(lines as never);
    await expect(svc.updateComponent(user, 'c1', { isActive: false })).rejects.toMatchObject({
      response: { code: 'COMPONENT_IN_USE', details: { employeeCount: 2 }, message: expect.stringContaining('2 employees.') },
    });
    await expect(svc.updateComponent(user, 'c1', { isActive: false, lastDay: '2027-05-31' })).rejects.toMatchObject({
      response: { code: 'LATER_PAY_LINES', details: { employeeCount: 2 }, message: expect.stringContaining('2 employees have') },
    });
    expect(tx.employeeSalaryStructureLine.updateMany).not.toHaveBeenCalled();
    expect(tx.salaryComponent.update).not.toHaveBeenCalled();

    const [endedOn, voidedAt] = [parseDay('2027-05-31'), new Date()];
    tx.employeeSalaryStructureLine.findMany
      .mockResolvedValueOnce(lines as never)
      .mockResolvedValueOnce([{ ...lines[0], endedOn, endedAt: voidedAt }, { ...lines[1], voidedAt }, { ...lines[2], voidedAt }] as never);
    await svc.updateComponent(user, 'c1', { isActive: false, lastDay: '2027-05-31', confirmLaterLines: true });
    const [voided, ended, ...derived] = tx.employeeSalaryStructureLine.updateMany.mock.calls.map(([args]) => args);
    expect(voided).toMatchObject({ where: { voidedAt: null, effectiveFrom: { gt: endedOn } }, data: { voidedAt: expect.any(Date) } });
    expect(ended).toMatchObject({ where: { voidedAt: null, effectiveFrom: { lte: endedOn } }, data: { endedOn, endedAt: expect.any(Date) } });
    expect(derived).toEqual([
      { where: { id: { in: ['l2', 'l3'] } }, data: { endReason: 'CORRECTED', effectiveTo: null, supersededAt: voidedAt } },
      { where: { id: { in: ['l1'] } }, data: { endReason: 'REMOVED', effectiveTo: endedOn, supersededAt: voidedAt } },
    ]);
    expect(tx.salaryComponent.update).toHaveBeenCalled();
  });

  it('refuses a last day without switching off, and leaves pay alone when switched on', async () => {
    const { svc, tx, user } = setup();
    await expect(svc.updateComponent(user, 'c1', { lastDay: '2027-05-31' })).rejects.toBeInstanceOf(BadRequestException);
    await svc.updateComponent(user, 'c1', { isActive: true });
    expect(tx.employeeSalaryStructureLine.updateMany).not.toHaveBeenCalled();
  });
});

describe('setting pay', () => {
  it('stores what was typed as the last entry, with the pay type of the employee', async () => {
    const { svc, tx, user } = setup();
    const later = new Date(Date.now() + 60_000);
    tx.employee.findUnique.mockResolvedValue({ companyId: 'co-1', payType: 'HOURLY' });
    tx.employeeSalaryStructureLine.aggregate.mockResolvedValue({ _max: { createdAt: later } });
    tx.employeeSalaryStructureLine.findMany.mockResolvedValue([]);
    tx.employeeSalaryStructureLine.findUniqueOrThrow.mockResolvedValue({ ...payLine('e1', 'c1', '120'), id: 'l1', component: { code: 'HRA' } });
    await svc.addStructureLine(user, 'e1', { componentId: 'c1', amount: 120 });
    expect(tx.employeeSalaryStructureLine.create.mock.calls[0][0].data).toMatchObject({ payType: 'HOURLY', createdAt: new Date(later.getTime() + 1) });
  });
});

describe('a change of pay that waits for the Owner', () => {
  it('is asked for again when somebody else asked for the same part at that moment', async () => {
    const { svc, prisma, tx, user } = setup({ hrIsOn: true });
    const hr = { ...user, role: RoleName.SALES, isHr: true };
    prisma.hrCompanyRule.findMany.mockResolvedValue([{ key: 'PAYROLL_APPROVAL', value: 'OWNER_ALL', validFrom: parseDay('2026-01-01') }] as never);
    tx.hrHistory.create.mockResolvedValue({ id: 'h1' });
    tx.employeeSalaryStructureLine.findUnique.mockResolvedValue({ ...payLine('e1', 'c1', '120'), companyId: 'co-1', unit: 'AMOUNT', employee: SOMEBODY, component: { id: 'c1', code: 'HRA', name: 'House allowance', kind: 'HOUSE_RENT', percentOf: null } });
    const taken = () => new Prisma.PrismaClientKnownRequestError('taken', { code: 'P2002', clientVersion: 'x' });
    tx.hrPayChange.create.mockRejectedValueOnce(taken());
    expect(await svc.addStructureLine(hr, 'e1', { componentId: 'c1', amount: 120, reason: 'Raise' })).toEqual({ waits: true });
    tx.hrPayChange.create.mockRejectedValueOnce(taken());
    expect(await svc.removeStructureLine(hr, 'l1', '2027-05-31', 'Leaves')).toEqual({ waits: true });
    expect(tx.hrPayChange.create).toHaveBeenCalledTimes(4);
  });
});

describe('payroll with an HR role in the company', () => {
  const refusal = (expected: string) => expect.objectContaining({ status: 403, response: expect.objectContaining({ code: expected }) });
  const shown = { expectedNetTotal: '6400', reviewedAt: '2027-06-01T05:00:00.123Z' };
  const withHr = (over: Parameters<typeof setup>[0] = {}) => {
    const made = setup({ hrIsOn: true, ...over });
    return { ...made, hr: { ...made.user, id: 'hr-1', role: RoleName.SALES, isHr: true } as RequestUser };
  };

  it('only the Owner approves, and sends back a run that is approved', async () => {
    const { svc, user, hr, run } = withHr({ status: 'REVIEW' });
    await expect(svc.approve(hr, 'run-9', shown)).rejects.toEqual(refusal('OWNER_ONLY'));
    await svc.approve(user, 'run-9', shown);
    expect(run.status).toBe('APPROVED');
    await expect(svc.returnToDraft(hr, 'run-9', { reason: 'wrong' })).rejects.toEqual(refusal('OWNER_ONLY'));
    expect(run.status).toBe('APPROVED');
    await svc.returnToDraft(user, 'run-9', { reason: 'wrong' });
    expect(run.status).toBe('DRAFT');
  });

  it('HR sends back a run in review', async () => {
    const { svc, hr, run } = withHr({ status: 'REVIEW' });
    await svc.returnToDraft(hr, 'run-9', { reason: 'wrong' });
    expect(run.status).toBe('DRAFT');
  });

  it('refuses to approve a run that went back and came again with the same total, or without saying which one was shown', async () => {
    const { svc, user, run } = withHr({ status: 'REVIEW' });
    await expect(svc.approve(user, 'run-9', { ...shown, reviewedAt: '2027-06-01T04:00:00.000Z' })).rejects.toEqual(code('RUN_TOTAL_CHANGED'));
    await expect(svc.approve(user, 'run-9', { expectedNetTotal: '6400' })).rejects.toEqual(code('RUN_TOTAL_CHANGED'));
    expect(run.status).toBe('REVIEW');
  });

  it('checks which run was shown for every company, when the page says it', async () => {
    const { svc, user } = setup({ status: 'REVIEW' });
    await expect(svc.approve(user, 'run-9', { ...shown, reviewedAt: '2027-06-01T04:00:00.000Z' })).rejects.toEqual(code('RUN_TOTAL_CHANGED'));
    await expect(svc.approve(user, 'run-9', { expectedNetTotal: '6400' })).resolves.toBeTruthy();
  });

  it('HR changes no pay of their own, by any way in', async () => {
    const { svc, tx, user, hr } = withHr();
    const own = { ...SOMEBODY, userId: 'hr-1' };
    tx.employee.findUnique.mockResolvedValue({ companyId: 'co-1', payType: 'MONTHLY', ...own });
    await expect(svc.addStructureLine(hr, 'e1', { componentId: 'c1', amount: 9000 })).rejects.toEqual(refusal('OWN_RECORD'));
    tx.employeeSalaryStructureLine.findUnique.mockResolvedValue({ companyId: 'co-1', employeeId: 'e1', componentId: 'c1', effectiveFrom: parseDay('2027-01-01'), effectiveTo: null, endReason: null, employee: own });
    await expect(svc.removeStructureLine(hr, 'l1', '2027-05-31')).rejects.toEqual(refusal('OWN_RECORD'));
    tx.payslip.findUnique.mockResolvedValue({ companyId: 'co-1', runId: 'run-9', employeeId: 'e1', employee: own, run: { status: 'DRAFT' } } as never);
    await expect(svc.addPayslipLine(hr, 'p1', { name: 'Bonus', type: 'EARNING', amount: 5 } as never)).rejects.toEqual(refusal('OWN_RECORD'));
    tx.payslipLine.findUnique.mockResolvedValue({ name: 'Loan', type: 'DEDUCTION', amount: D('5'), isManual: true, componentId: null, payslipId: 'p1', payslip: { companyId: 'co-1', runId: 'run-9', employeeId: 'e1', employee: own, run: { status: 'DRAFT' } } });
    await expect(svc.removePayslipLine(hr, 'line-1')).rejects.toEqual(refusal('OWN_RECORD'));
    tx.employeeSalaryStructureLine.findMany.mockResolvedValue([{ ...payLine('e1', 'c1', '7000'), employee: own }] as never);
    await expect(svc.updateComponent(hr, 'c1', { isActive: false, lastDay: '2027-05-31' })).rejects.toEqual(refusal('OWN_RECORD'));
    expect(tx.hrHistory.create).not.toHaveBeenCalled();
    expect(tx.employeeSalaryStructureLine.create).not.toHaveBeenCalled();
    expect(tx.payslipLine.create).not.toHaveBeenCalled();
    expect(tx.payslipLine.delete).not.toHaveBeenCalled();
    await expect(svc.addPayslipLine({ ...user, id: 'hr-1' }, 'p1', { name: 'Bonus', type: 'EARNING', amount: 5 } as never)).resolves.toBeTruthy();
  });

  it.each([
    ['DRAFT', ['generate', 'review'], ['generate', 'review']],
    ['REVIEW', ['approve', 'return'], ['return']],
    ['APPROVED', ['return', 'pay'], ['pay']],
    ['PAID', [], []],
  ])('says what the Owner and HR may do with a run that is %s', async (status, owner, byHr) => {
    const { svc, prisma, tx, user, hr, run } = withHr({ status });
    prisma.payrollRun.findUnique.mockResolvedValue({ ...run, payslips: [], notCalculated: null });
    Object.assign(prisma, { employee: tx.employee, employeeSalaryStructureLine: tx.employeeSalaryStructureLine });
    expect((await svc.getRun(user, 'run-9')).actions).toEqual(owner);
    expect((await svc.getRun(hr, 'run-9')).actions).toEqual(byHr);
    expect((await svc.getRun({ ...hr, permissions: ['payroll:read'] }, 'run-9')).actions).toEqual([]);
  });
});

it('a draft stays when a bank file was made for it, and nothing of it is deleted', async () => {
  const { svc, tx, user } = setup();
  const deleteMany = jest.fn();
  Object.assign(tx.payrollRun, { findMany: jest.fn().mockResolvedValue([{ id: 'run-9', periodYear: 2027, periodMonth: 5, ownerOnly: false, payslips: [] }]), deleteMany });
  const findFirst = jest.fn().mockResolvedValue({ id: 'file-1' });
  Object.assign(tx, { hrPaymentFile: { findFirst } });
  await expect(svc.deleteDrafts(tx as never, user, { method: 'FULL' })).rejects.toEqual(code('RUN_HAS_FILES'));
  expect(findFirst).toHaveBeenCalledWith(expect.objectContaining({ where: { runId: { in: ['run-9'] } } }));
  expect(deleteMany).not.toHaveBeenCalled();
  expect(tx.hrHistory.create).not.toHaveBeenCalled();
  findFirst.mockResolvedValue(null);
  await svc.deleteDrafts(tx as never, user, { method: 'FULL' });
  expect(deleteMany).toHaveBeenCalledTimes(1);
});

describe('the export of a paid run', () => {
  const HEAD = 'Employee number,Name,Gross,Deductions,Net';
  const MARK = 'This file holds pay that only the Owner sees. Do not pass it on.';

  it.each([
    ['of HR', { ownerOnly: false, type: 'MONTHLY' }, false, RoleName.OWNER, 'payroll-2027-05.csv', [HEAD]],
    ['of HR with somebody hidden since, for the Owner', { ownerOnly: false, type: 'MONTHLY' }, true, RoleName.OWNER, 'payroll-2027-05-with-hidden-pay.csv', [MARK, HEAD]],
    ['of HR with somebody hidden since, for others', { ownerOnly: false, type: 'MONTHLY' }, true, RoleName.ACCOUNTANT, 'payroll-2027-05.csv', [HEAD]],
    ['of the Owner alone', { ownerOnly: true, type: 'MONTHLY' }, true, RoleName.OWNER, 'payroll-2027-05-own.csv', [MARK, HEAD]],
    ['of somebody who leaves', { ownerOnly: false, type: 'LEAVER' }, false, RoleName.OWNER, 'payroll-2027-05-leaver-run-.csv', [HEAD]],
  ])('says in its name and its first line what is in it: %s', async (_, facts, isHidden, role, filename, top) => {
    const { svc, prisma, tx, audit, user } = setup();
    jest.spyOn(svc, 'getRun').mockResolvedValue({ periodYear: 2027, periodMonth: 5, status: 'PAID', payslips: [{ employee: { employeeCode: 'E1', name: 'Asha' }, gross: '1.00', deductions: '0.00', net: '1.00' }] } as never);
    Object.assign(prisma.payrollRun, { findUniqueOrThrow: jest.fn().mockResolvedValue(facts) });
    Object.assign(prisma, { payslip: { findFirst: jest.fn().mockResolvedValue(isHidden ? { id: 'p1' } : null) } });
    const file = await svc.exportRun({ ...user, role }, 'run-9');
    expect(file.filename).toBe(filename);
    expect(file.content.toString('utf8').replace(/^\uFEFF/, '').trim().split('\r\n')).toEqual([...top, 'E1,Asha,1,0,1']);
    expect(tx.hrHistory.create).toHaveBeenCalledWith({ data: expect.objectContaining({ action: 'RUN_EXPORTED', ownerOnly: facts.ownerOnly }) });
    // Others read the audit log too.
    expect(audit.logRequired.mock.calls.map(([line]) => line.action)).toEqual(facts.ownerOnly ? [] : ['EXPORT_REPORT']);
  });

  it('has one row for each person, with all payslips of the run together', async () => {
    const { svc, prisma, tx, user } = setup();
    const slip = (id: string, gross: string, deductions: string, net: string) => ({ employee: { id, employeeCode: id, name: id }, gross, deductions, net });
    jest.spyOn(svc, 'getRun').mockResolvedValue({ periodYear: 2027, periodMonth: 5, status: 'PAID', payslips: [slip('Asha', '1800.00', '230.00', '1570.00'), slip('Bala', '1.10', '0.00', '1.10'), slip('Asha', '18000.00', '2295.00', '15705.00')] } as never);
    Object.assign(prisma.payrollRun, { findUniqueOrThrow: jest.fn().mockResolvedValue({ ownerOnly: false, type: 'MONTHLY' }) });
    Object.assign(prisma, { payslip: { findFirst: jest.fn().mockResolvedValue(null) } });
    const { content } = await svc.exportRun(user, 'run-9');
    expect(content.toString('utf8').replace(/^\uFEFF/, '').trim().split('\r\n')).toEqual([HEAD, 'Asha,Asha,19800,2525,17275', 'Bala,Bala,1.1,0,1.1']);
    expect(tx.hrHistory.create).toHaveBeenCalledWith({ data: expect.objectContaining({ changes: expect.arrayContaining([{ field: 'employeeCount', to: '2' }]) }) });
  });
});

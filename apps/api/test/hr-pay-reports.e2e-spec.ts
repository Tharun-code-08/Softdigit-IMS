import { randomUUID } from 'node:crypto';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import type { RequestUser } from '../src/common/types/request-user';
import { PayReportsService } from '../src/modules/payroll/reports/pay-reports.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** The salary register and the cost by shop, against the database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Reports about pay (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let reports: PayReportsService;
  const audit = { logRequired: jest.fn(async () => undefined) };
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  const JANUARY = { from: '2027-01', to: '2027-01' };
  const userOf = (companyId: string, role: RoleName) => ({ id: randomUUID(), companyId, role, permissions: ['payroll:read'] }) as unknown as RequestUser;

  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `RP${tag}${++seq}`, companyName: `Reports ${tag} ${seq}` } });
    companies.push(companyId);
    const shopOf = async (shopName: string) => (await prisma.shop.create({ data: { companyId, shopNumber: `RP-${tag}-${++seq}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `rp-${tag}-${seq}@e2e.local` } })).id;
    const runOf = (more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) => prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'APPROVED', pfAdmin: 500, ...more } });
    const slipOf = async (run: { id: string; periodMonth: number }, name: string, shopId: string | null, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name, shopId, ...more } });
      await prisma.payslip.create({
        data: {
          runId: run.id, companyId, employeeId, forYear: 2027, forMonth: run.periodMonth, gross: 1_000, deductions: 100, net: 900,
          lines: { create: [{ name: 'Basic', type: 'EARNING', amount: 1_000, kind: 'BASIC', source: 'PAY', wageGroup: 'FULL' }, { name: 'Damage', type: 'DEDUCTION', amount: 100, kind: 'DAMAGE', source: 'PAY' }] },
        },
      });
      return employeeId;
    };
    return { companyId, shopOf, runOf, slipOf, owner: userOf(companyId, RoleName.OWNER), accountant: userOf(companyId, RoleName.ACCOUNTANT) };
  }

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    reports = new PayReportsService(prisma, audit as never);
  });
  beforeEach(() => jest.clearAllMocks());
  afterAll(async () => {
    if (!prisma) return;
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('have the approved runs of the months, and nothing that is still open', async () => {
    const { runOf, slipOf, accountant } = await company();
    await slipOf(await runOf(), 'Asha', null);
    await slipOf(await runOf({ periodMonth: 2, status: 'REVIEW' }), 'Bala', null);
    await slipOf(await runOf({ periodMonth: 3, status: 'PAID' }), 'Devi', null);
    const { data } = await reports.register(accountant, { from: '2027-01', to: '2027-03' });
    expect(data.rows.map(({ name, month, amounts }) => [name, month, amounts])).toEqual([['Asha', '2027-01', ['1000.00', '100.00']], ['Devi', '2027-03', ['1000.00', '100.00']]]);
    expect((await reports.register(accountant, JANUARY)).data.rows).toHaveLength(1);
    await expect(reports.register(accountant, { from: '2026-10', to: '2027-10' })).rejects.toMatchObject({ response: { details: { field: 'to' } } });
  });

  it("leave out whoever only the Owner sees, say how many, and tell no admin charge then", async () => {
    const { runOf, slipOf, owner, accountant } = await company();
    const run = await runOf();
    await slipOf(run, 'Asha', null);
    await slipOf(run, 'Farid', null, { payHiddenAt: new Date() });
    await slipOf(await runOf({ ownerOnly: true }), 'Geeta', null);
    expect(await reports.register(accountant, JANUARY)).toMatchObject({ data: { rows: [{ name: 'Asha' }] }, meta: { inOwnersRun: 2 } });
    expect(await reports.costs(accountant, JANUARY)).toMatchObject({ data: { adminCharge: null, total: '1000.00' } });
    expect(await reports.costs(owner, JANUARY)).toMatchObject({ data: { rows: [{ people: 3 }], adminCharge: '1000.00', total: '4000.00' }, meta: { inOwnersRun: 0 } });
  });

  it('count a month for the home shop at its end', async () => {
    const { companyId, shopOf, runOf, slipOf, accountant } = await company();
    const [north, south] = [await shopOf('North'), await shopOf('South')];
    const moved = await slipOf(await runOf(), 'Asha', south);
    await prisma.hrHomeShop.createMany({ data: [{ companyId, employeeId: moved, validFrom: null, shopId: south }, { companyId, employeeId: moved, validFrom: new Date('2027-01-20'), shopId: north }, { companyId, employeeId: moved, validFrom: new Date('2027-02-01'), shopId: south }] });
    expect((await reports.costs(accountant, JANUARY)).data.rows.map(({ shop, total }) => [shop?.name, total])).toEqual([['North', '1000.00']]);
    expect((await reports.register(accountant, { ...JANUARY, shopId: south })).data.rows).toEqual([]);
  });

  it('keep the shop that the payslip has, whatever is entered later', async () => {
    const { companyId, shopOf, runOf, slipOf, accountant } = await company();
    const [north, south] = [await shopOf('North'), await shopOf('South')];
    const run = await runOf({ status: 'PAID' });
    const asha = await slipOf(run, 'Asha', south);
    const printed = (shop: string | null, more: { shopId?: string } = {}) => prisma.payslip.updateMany({ where: { runId: run.id }, data: { printed: { name: 'Asha', employeeCode: 'E-1', shop, ...more } } });
    await printed('South');
    await prisma.hrHomeShop.createMany({ data: [{ companyId, employeeId: asha, validFrom: null, shopId: south }, { companyId, employeeId: asha, validFrom: new Date('2027-01-20'), shopId: north }] });
    const shops = async () => (await reports.costs(accountant, JANUARY)).data.rows.map(({ shop }) => shop?.name ?? null);
    expect(await shops()).toEqual(['South']);
    expect((await reports.register(accountant, { ...JANUARY, shopId: south })).data.rows).toHaveLength(1);
    await printed(null);
    expect(await shops()).toEqual([null]);
    // The shop has another name by now.
    await printed('South Street');
    expect(await shops()).toEqual(['North']);
    // By its id it is found all the same, also when another shop has taken the old name.
    await printed('South', { shopId: south });
    await prisma.shop.update({ where: { id: south }, data: { shopName: 'South Street' } });
    await shopOf('South');
    expect(await shops()).toEqual(['South Street']);
  });

  it('go out as a file with a line in the history that has no amount', async () => {
    const { companyId, runOf, slipOf, accountant } = await company();
    await slipOf(await runOf(), 'Asha', null);
    const { name, content } = await reports.file(accountant, 'salary-register', { ...JANUARY, format: 'xlsx' });
    expect(name).toBe('salary-register-2027-01.xlsx');
    const [sheet] = Object.values(XLSX.read(content).Sheets);
    expect(XLSX.utils.sheet_to_json<Record<string, unknown>>(sheet)).toMatchObject([{ Name: 'Asha', Basic: 1_000, 'Net pay': 900 }, { Name: 'Total', 'Net pay': 900 }]);
    expect(await prisma.hrHistory.findMany({ where: { companyId } })).toMatchObject([{ action: 'PAY_REPORT_EXPORTED', changes: [{ field: 'report', to: 'salary-register' }, { field: 'period', to: '2027-01' }] }]);
    expect(audit.logRequired).toHaveBeenCalledTimes(1);
  });

  it('say in the file too that somebody is left out', async () => {
    const { runOf, slipOf, owner, accountant } = await company();
    const run = await runOf();
    await slipOf(run, 'Asha', null);
    await slipOf(run, 'Farid', null, { payHiddenAt: new Date() });
    const textOf = async (user: RequestUser, report: 'salary-register' | 'cost-by-shop') => (await reports.file(user, report, { ...JANUARY, format: 'csv' })).content.toString('utf8');
    for (const report of ['salary-register', 'cost-by-shop'] as const) {
      expect(await textOf(accountant, report)).toContain("1 person is in the Owner's run and not in this report.");
      expect(await textOf(owner, report)).not.toContain("Owner's run");
    }
    expect(await textOf(accountant, 'cost-by-shop')).toContain('The PF admin charge, which is for the whole company, is not in here.');
  });

  it('have the share of the company for the welfare fund in the month in which it is due', async () => {
    const { companyId, runOf, slipOf, accountant } = await company();
    const run = await runOf({ periodYear: 2026, periodMonth: 12 });
    await slipOf(run, 'Asha', null);
    const [{ id: payslipId }] = await prisma.payslip.updateManyAndReturn({ where: { runId: run.id }, data: { forYear: 2026 }, select: { id: true } });
    await prisma.payslipStatutory.create({ data: { payslipId, companyId, month: new Date('2026-12-01'), wages: 1_000, welfareEmployee: 20, welfareEmployer: 40, law: {} } });
    const december = { from: '2026-12', to: '2026-12' };
    expect(await reports.register(accountant, december)).toMatchObject({ data: { rows: [{ name: 'Asha', company: '40.00' }], totals: { company: '40.00' } } });
    // The pay of 1,000, the 40, and the admin charge of 500.
    expect(await reports.costs(accountant, december)).toMatchObject({ data: { rows: [{ esi: '0.00', welfareFund: '40.00', total: '1040.00' }], total: '1540.00' } });
  });

  it('know nothing of what the company paid on top in a month of the older payroll', async () => {
    const { runOf, slipOf, accountant } = await company();
    await slipOf(await runOf({ method: 'SIMPLE', pfAdmin: 0 }), 'Asha', null);
    await slipOf(await runOf({ periodMonth: 2 }), 'Bala', null);
    const { data } = await reports.register(accountant, { from: '2027-01', to: '2027-02' });
    expect([data.rows.map(({ name, company }) => [name, company]), data.withoutCompanyPart]).toEqual([[['Asha', null], ['Bala', '0.00']], 1]);
    // Nor of the admin charge, which is not zero then.
    expect((await reports.costs(accountant, JANUARY)).data.adminCharge).toBeNull();
    expect((await reports.costs(accountant, { from: '2027-01', to: '2027-02' })).data.adminCharge).toBe('500.00');
  });

  it('another company sees nothing of them', async () => {
    const [here, there] = [await company(), await company()];
    await here.slipOf(await here.runOf(), 'Asha', null);
    expect((await reports.register(there.owner, JANUARY)).data.rows).toEqual([]);
  });
});

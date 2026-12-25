import { randomUUID } from 'crypto';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { monthsLater } from '../src/modules/payroll/pay-months';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** Percentages in the pay, and who is in PF and ESI, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Salary of a person (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; employeeId: string };

  /** With one person, Asha. */
  async function company(): Promise<Company> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `SA${tag}${++seq}`, companyName: `Salary ${tag} ${seq}` } });
    companies.push(companyId);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
    return { companyId, employeeId };
  }

  /** Makes a row of each table, complete but for what a test gives it. */
  function rowsOf({ companyId, employeeId }: Company) {
    const now = new Date();
    const decided = { companyId, employeeId, month: parseDay('2027-01-01'), enteredById: randomUUID(), enteredAt: now };
    return {
      part: (more: Partial<Prisma.SalaryComponentUncheckedCreateInput> = {}) => prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Part', ...more } }),
      line: (componentId: string, amount: number, more: Partial<Prisma.EmployeeSalaryStructureLineUncheckedCreateInput> = {}) => prisma.employeeSalaryStructureLine.create({
        data: { companyId, employeeId, componentId, amount, payType: 'MONTHLY', typedOn: parseDay('2026-01-01'), effectiveFrom: parseDay('2026-01-01'), ...more },
      }),
      facts: (more: Partial<Prisma.HrPersonStatutoryUncheckedCreateInput> = {}) => prisma.hrPersonStatutory.create({ data: { companyId, employeeId, version: 1, changedById: randomUUID(), changedAt: now, ...more } }),
      pf: (more: Partial<Prisma.HrPfCoverUncheckedCreateInput> = {}) => prisma.hrPfCover.create({ data: { ...decided, cover: 'PF_AND_PENSION', employeeOn: 'CEILING', employerOn: 'CEILING', ...more } }),
      esi: (more: Partial<Prisma.HrEsiCoverUncheckedCreateInput> = {}) => prisma.hrEsiCover.create({ data: { ...decided, cover: 'IN', ...more } }),
    };
  }
  const RENT = { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' } as const;
  const FULL_PAY = { employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY' } as const;
  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('the database refuses a row that breaks a rule of percentages, covers or facts', async () => {
    const { part, line, facts, pf, esi } = rowsOf(await company());
    const basic = await part({ kind: 'BASIC', wageGroup: 'FULL' });
    const percentage = { calc: 'PERCENT', percentOfId: basic.id } as const;
    const rent = await part({ ...RENT, ...percentage });
    const ownId = randomUUID();
    const calc = 'salary_components_calc_check';
    const unit = 'employee_salary_structure_lines_unit_check';
    const notPaid = 'hr_person_statutory_not_paid_check';
    const until = 'hr_esi_covers_until_check';
    const bad: [string, string, () => Promise<unknown>][] = [
      ['a percentage of nothing', calc, () => part({ ...RENT, calc: 'PERCENT' })],
      ['an amount of another part', calc, () => part({ ...RENT, percentOfId: basic.id })],
      ['a percentage of itself', calc, () => part({ ...RENT, id: ownId, calc: 'PERCENT', percentOfId: ownId })],
      ['a deduction as a percentage', calc, () => part({ type: 'DEDUCTION', kind: 'UNION', ...percentage })],
      ['a percentage without a kind', calc, () => part(percentage)],
      ['0%', unit, () => line(rent.id, 0, { unit: 'PERCENT' })],
      ['more than 1,000%', unit, () => line(rent.id, 1000.01, { unit: 'PERCENT' })],
      ['not paid from the 2nd on', notPaid, () => facts({ notPaidFrom: parseDay('2027-01-02'), notPaidReason: 'Partner' })],
      ['not paid without a reason', notPaid, () => facts({ notPaidFrom: parseDay('2027-01-01') })],
      ['a reason without its month', notPaid, () => facts({ notPaidReason: 'Partner' })],
      ['a PF cover from the 2nd on', 'hr_pf_covers_month_check', () => pf({ month: parseDay('2027-01-02') })],
      ['full pay only for the company', 'hr_pf_covers_employer_on_check', () => pf({ employerOn: 'FULL_PAY' })],
      ['out of PF, with full pay for the person', 'hr_pf_covers_out_check', () => pf({ cover: 'OUT', employeeOn: 'FULL_PAY' })],
      ['out of PF, with full pay for both', 'hr_pf_covers_out_check', () => pf({ cover: 'OUT', ...FULL_PAY })],
      ['an ESI cover from the 2nd on', 'hr_esi_covers_month_check', () => esi({ month: parseDay('2027-01-02') })],
      ['until the end of a half-year without its day', until, () => esi({ cover: 'UNTIL_PERIOD_END' })],
      ['in ESI with a last day', until, () => esi({ until: parseDay('2027-03-31') })],
      ['out of ESI with a last day', until, () => esi({ cover: 'OUT', until: parseDay('2027-03-31') })],
    ];
    for (const day of ['2027-03-30', '2027-09-29', '2027-12-31', '2027-03-01']) bad.push([`until ${day}`, until, () => esi({ cover: 'UNTIL_PERIOD_END', until: parseDay(day) })]);
    for (const [what, rule, write] of bad) expect([what, await refusedBy(write())]).toEqual([what, rule]);

    // Each of these in a month of its own.
    const monthAt = (at: number) => monthsLater(parseDay('2027-01-01'), at);
    const pfCovers: Parameters<typeof pf>[0][] = [{}, { employeeOn: 'FULL_PAY' }, FULL_PAY, { cover: 'PF_ONLY', ...FULL_PAY }, { cover: 'OUT' }];
    const esiCovers: Parameters<typeof esi>[0][] = [{}, { cover: 'OUT' }, ...['2027-03-31', '2027-09-30'].map((day) => ({ cover: 'UNTIL_PERIOD_END', until: parseDay(day) }) as const)];
    for (const [at, amount] of [0.01, 40, 1000].entries()) await line(rent.id, amount, { unit: 'PERCENT', effectiveFrom: monthAt(at) });
    for (const [at, cover] of pfCovers.entries()) await pf({ month: monthAt(at), ...cover });
    for (const [at, cover] of esiCovers.entries()) await esi({ month: monthAt(at), ...cover });
    await facts({ notPaidFrom: monthAt(1), notPaidReason: 'Partner', disabilityFrom: parseDay('2027-01-15') });
    // One decision for a month.
    for (const twice of [pf, esi]) await expect(twice()).rejects.toMatchObject({ code: 'P2002' });
  });

  it('covers and facts go with the person', async () => {
    const { companyId, employeeId } = await company();
    const { facts, pf, esi } = rowsOf({ companyId, employeeId });
    await Promise.all([facts(), pf(), esi()]);
    await prisma.employee.delete({ where: { id: employeeId } });
    const ofCompany = { where: { companyId } };
    expect(await Promise.all([prisma.hrPersonStatutory.count(ofCompany), prisma.hrPfCover.count(ofCompany), prisma.hrEsiCover.count(ofCompany)])).toEqual([0, 0, 0]);
  });

  it('a part that another one is a percentage of does not go alone, but with the whole company', async () => {
    const { companyId, employeeId } = await company();
    const { part } = rowsOf({ companyId, employeeId });
    const basic = await part({ kind: 'BASIC', wageGroup: 'FULL' });
    await part({ ...RENT, calc: 'PERCENT', percentOfId: basic.id });
    expect(await refusedBy(prisma.salaryComponent.delete({ where: { id: basic.id } }))).toBe('salary_components_percent_of_id_fkey');
    await deleteTestCompanies(prisma, [companyId]);
    expect(await prisma.salaryComponent.count({ where: { companyId } })).toBe(0);
  });

  it('payroll as it was pays what an older server entered, also beside a percentage from a later month', async () => {
    const { companyId, employeeId } = await company();
    const { part, line } = rowsOf({ companyId, employeeId });
    const [basicId, pfId, from] = [randomUUID(), randomUUID(), parseDay('2026-01-01')];
    // That server knows none of the new columns.
    for (const [id, name, type, amount] of [[basicId, 'Basic pay', 'EARNING', 18_000], [pfId, 'PF', 'DEDUCTION', 1_800]] as const) {
      await prisma.$executeRaw`INSERT INTO salary_components (id, company_id, code, name, type, updated_at) VALUES (${id}::uuid, ${companyId}::uuid, ${name}, ${name}, ${type}::"SalaryComponentType", now())`;
      await prisma.$executeRaw`INSERT INTO employee_salary_structure_lines (id, company_id, employee_id, component_id, amount, pay_type, typed_on, effective_from)
        VALUES (gen_random_uuid(), ${companyId}::uuid, ${employeeId}::uuid, ${id}::uuid, ${amount}, 'MONTHLY', ${from}::date, ${from}::date)`;
    }
    expect(await prisma.salaryComponent.findUniqueOrThrow({ where: { id: basicId } })).toMatchObject({ calc: 'FIXED', percentOfId: null });
    expect(await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { componentId: basicId } })).toMatchObject({ unit: 'AMOUNT', reason: null });

    const payroll = new PayrollService(prisma, { logTenant: async () => undefined } as never, new HrOffice({ isEnabled: async () => false } as never));
    const owner: RequestUser = { id: randomUUID(), email: 'owner@e2e.local', role: RoleName.OWNER, shopId: null, companyId, tenantShopIds: [], permissions: ['payroll:read', 'payroll:manage'] };
    /** As over HTTP: inside the company, never above it. */
    const as = <T>(call: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
    const { id: runId } = await as(() => payroll.createRun(owner, { periodYear: 2026, periodMonth: 12 }));
    const paid = { created: 1, notCalculated: [], payGaps: [], grossTotal: '18000.00', deductionsTotal: '1800.00', netTotal: '16200.00' };
    expect(await as(() => payroll.generate(owner, runId))).toMatchObject(paid);

    const rent = await part({ ...RENT, calc: 'PERCENT', percentOfId: basicId });
    await line(rent.id, 40, { unit: 'PERCENT', effectiveFrom: parseDay('2027-01-01'), typedOn: parseDay('2026-12-20') });
    expect(await as(() => payroll.generate(owner, runId))).toMatchObject(paid);
  });
});

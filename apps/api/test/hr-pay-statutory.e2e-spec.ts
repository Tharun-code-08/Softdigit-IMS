import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BillingCycle, type Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = ['20270724050000_hr_statutory_kinds', '20270724051000_hr_statutory', '20270724052000_hr_payslip_statutory', '20270724053000_hr_payslip_line_groups', '20270724054000_hr_missed_pf'];

/** What the database keeps of PF, ESI and the deductions of a month (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('PF, ESI and the deductions of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Input = Partial<Prisma.HrPayInputUncheckedCreateInput>;
  type Line = Partial<Prisma.PayslipLineUncheckedCreateInput>;
  type Owed = Partial<Prisma.HrOwedUncheckedCreateInput>;
  type Statutory = Partial<Prisma.PayslipStatutoryUncheckedCreateInput>;

  /** With one person, a deduction, a finished run of October 2026 and a payslip of November, and what makes a row of each table. */
  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `ST${tag}${++seq}`, companyName: `Statutory ${tag} ${seq}` } });
    companies.push(companyId);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
    const { id: componentId } = await prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Damage', type: 'DEDUCTION', kind: 'DAMAGE' } });
    const runOf = (periodMonth: number) => prisma.payrollRun.create({ data: { companyId, periodYear: 2026, periodMonth, method: 'FULL' } });
    const [october, november] = [await runOf(10), await runOf(11)];
    const { id: payslipId } = await prisma.payslip.create({ data: { runId: november.id, companyId, employeeId, forYear: 2026, forMonth: 11 } });
    const typed = { companyId, employeeId, month: parseDay('2026-11-01'), reason: 'As told', enteredById: randomUUID(), enteredAt: new Date() };
    const left = { companyId, employeeId, kind: 'OTHER', month: parseDay('2026-10-01'), componentId, amount: 1_295, runId: october.id, madeAt: new Date() } as const;
    return {
      companyId, componentId, payslipId, octoberId: october.id,
      input: (more: Input) => prisma.hrPayInput.create({ data: { ...typed, kind: 'PF_MISSED', key: randomUUID(), ...more } }),
      line: (more: Line) => prisma.payslipLine.create({ data: { payslipId, name: 'Line', type: 'DEDUCTION', amount: 100, ...more } }),
      owed: (more: Owed = {}) => prisma.hrOwed.create({ data: { ...left, ...more } }),
      statutory: async (more: Statutory) => {
        await prisma.payslipStatutory.deleteMany({ where: { payslipId } });
        return prisma.payslipStatutory.create({ data: { payslipId, companyId, month: parseDay('2026-11-01'), wages: 18_000, law: { PF_RATE: '2025-11-21' }, ...more } });
      },
    };
  }
  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);
  const takenOut = () => ({ takenOutAt: new Date(), takenOutById: randomUUID() });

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

  const october = { missedMonth: parseDay('2026-10-01') };
  const byCompany = { ...october, paidBy: 'COMPANY' } as const;

  it('the database refuses an input for PF of an earlier month, a tax or a court order that breaks a rule', async () => {
    const { componentId, input } = await company();
    const [value, missed, month] = ['value', 'missed', 'missed_month'].map((name) => `hr_pay_inputs_${name}_check`);
    const bad: [string, string, Input][] = [
      ['an amount', value, { ...byCompany, amount: 2_160 }],
      ['a number', value, { ...byCompany, number: 1 }],
      ['no month', missed, {}],
      ['nobody who pays', missed, october],
      ['the employee without a consent', missed, { ...october, paidBy: 'EMPLOYEE' }],
      ['the company with a consent', missed, { ...byCompany, consent: 'PF/12' }],
      ['a bonus with an earlier month', missed, { ...byCompany, kind: 'ARREARS_BY_HAND', amount: 100 }],
      ['from the 2nd on', month, { ...byCompany, missedMonth: parseDay('2026-10-02') }],
      ['the month itself', month, { ...byCompany, missedMonth: parseDay('2026-11-01') }],
      ['a tax without an amount', value, { kind: 'INCOME_TAX' }],
      ['a tax of 0', value, { kind: 'INCOME_TAX', amount: 0 }],
      ['a court order with a number', value, { kind: 'COURT_ORDER', number: 1 }],
      ['a court order with a part', 'hr_pay_inputs_component_check', { kind: 'COURT_ORDER', amount: 1, componentId }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(input(more))]).toEqual([what, rule]);
    const good: Input[] = [byCompany, { paidBy: 'EMPLOYEE', consent: 'PF/12', missedMonth: parseDay('2026-09-01') }, { kind: 'INCOME_TAX', amount: 500 }, { kind: 'COURT_ORDER', amount: 0.01 }];
    for (const more of good) expect([more, await refusedBy(input(more))]).toEqual([more, 'written']);
  });

  it('PF of an earlier month counts once for a person and month', async () => {
    const { input } = await company();
    const { id } = await input(byCompany);
    await expect(input(byCompany)).rejects.toMatchObject({ code: 'P2002' });
    await input({ ...byCompany, month: parseDay('2026-12-01') });
    await prisma.hrPayInput.update({ where: { id }, data: takenOut() });
    await input(byCompany);
  });

  it('a payslip has all of PF or nothing of it, and the same for ESI', async () => {
    const { statutory } = await company();
    const inPf = {
      pfCover: 'PF_AND_PENSION', pfEmployeeOn: 'CEILING', pfEmployerOn: 'CEILING', pfWages: 18_000, pensionWages: 18_000, insuranceWages: 18_000, pfEmployee: 2_160, pension: 1_499, pfEmployer: 661, insurance: 90,
    } as const;
    const inEsi = { esiWages: 18_000, esiEmployee: 0, esiEmployer: 585 };
    const bad: [string, string, Statutory][] = [
      ...Object.keys(inPf).map((column): [string, string, Statutory] => [`without ${column}`, 'payslip_statutory_pf_check', { ...inPf, [column]: null }]),
      ['out, with amounts', 'payslip_statutory_pf_check', { ...inPf, pfCover: 'OUT' }],
      ['from the 2nd on', 'payslip_statutory_month_check', { month: parseDay('2026-11-02') }],
      ...Object.keys(inEsi).map((column): [string, string, Statutory] => [`without ${column}`, 'payslip_statutory_esi_check', { ...inEsi, [column]: null }]),
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(statutory(more))]).toEqual([what, rule]);
    for (const more of [{}, inPf, inEsi, { ...inPf, ...inEsi }]) expect(await refusedBy(statutory(more))).toBe('written');
  });

  it('a payslip has one row for each salary month', async () => {
    const { companyId, payslipId } = await company();
    const row = (month: string) => prisma.payslipStatutory.create({ data: { payslipId, companyId, month: parseDay(month), wages: 2_000, law: {} } });
    await row('2026-11-01');
    await row('2026-10-01');
    await expect(row('2026-11-01')).rejects.toMatchObject({ code: 'P2002' });
  });

  it('what is owed is above 0, and a deduction that was left over says of which month, part and run', async () => {
    const { owed } = await company();
    const other = 'hr_owed_other_check';
    const bad: [string, string, Owed][] = [
      ['nothing', 'hr_owed_amount_check', { amount: 0 }], ['from the 2nd on', 'hr_owed_month_check', { month: parseDay('2026-10-02') }],
      ['no month', other, { month: null }], ['no part', other, { componentId: null }], ['no run', other, { runId: null }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(owed(more))]).toEqual([what, rule]);
    for (const more of [{}, { kind: 'ADVANCE', month: null, componentId: null, runId: null }] as Owed[]) expect(await refusedBy(owed(more))).toBe('written');
  });

  it('only an earning of the new payroll has a group, and only a line that takes what is owed points to it', async () => {
    const { componentId, line, owed } = await company();
    const { id: owedId } = await owed();
    const bad: [string, string, Line][] = [
      ['a line of before with a group', 'payslip_lines_wage_group_check', { type: 'EARNING', wageGroup: 'FULL' }],
      ['a deduction with a group', 'payslip_lines_wage_group_check', { kind: 'PF', source: 'RULE', wageGroup: 'FULL' }],
      ['a rule that takes what is owed', 'payslip_lines_owed_check', { kind: 'PF', source: 'RULE', owedId }],
      ['a line of before that takes it', 'payslip_lines_owed_check', { owedId }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(line(more))]).toEqual([what, rule]);
    const good: Line[] = [
      { type: 'EARNING', kind: 'BASIC', source: 'PAY', wageGroup: 'NEVER' }, { type: 'EARNING', kind: 'BASIC', source: 'PAY' }, { kind: 'DAMAGE', source: 'OWED', componentId, owedId }, { kind: 'DAMAGE', source: 'OWED', componentId },
    ];
    for (const more of good) expect([more, await refusedBy(line(more))]).toEqual([more, 'written']);
  });

  it('what a run left over goes with the run, and a later payslip keeps its line; a part that is owed stays, and all goes with the company', async () => {
    const { companyId, componentId, octoberId, payslipId, line, owed, statutory } = await company();
    const { id: owedId } = await owed();
    const { id } = await line({ kind: 'DAMAGE', source: 'OWED', componentId, owedId });
    expect(await refusedBy(prisma.salaryComponent.delete({ where: { id: componentId } }))).toBe('hr_owed_component_id_fkey');
    await prisma.payrollRun.delete({ where: { id: octoberId } });
    expect(await prisma.hrOwed.count({ where: { id: owedId } })).toBe(0);
    expect(await prisma.payslipLine.findUniqueOrThrow({ where: { id } })).toMatchObject({ source: 'OWED', owedId: null });

    await owed({ kind: 'ADVANCE', runId: null });
    await statutory({});
    await prisma.payrollRun.deleteMany({ where: { companyId } });
    expect(await prisma.payslipStatutory.count({ where: { payslipId } })).toBe(0);
    await deleteTestCompanies(prisma, [companyId]);
    expect(await prisma.hrOwed.count({ where: { companyId } })).toBe(0);
  });

  it('running the migrations again changes nothing', async () => {
    const { companyId, input, line, owed, statutory } = await company();
    const { id: owedId } = await owed();
    await input(byCompany);
    await line({ kind: 'DAMAGE', source: 'OWED', owedId });
    await statutory({});
    const rows = async () => ({
      inputs: await prisma.hrPayInput.findMany({ where: { companyId } }), lines: await prisma.payslipLine.findMany({ where: { payslip: { companyId } } }),
      owed: await prisma.hrOwed.findMany({ where: { companyId } }), statutory: await prisma.payslipStatutory.findMany({ where: { companyId } }), law: await prisma.hrLawValue.findMany({ where: { key: 'DEDUCTIONS_LIMIT' } }),
    });
    const before = await rows();
    for (const name of MIGRATIONS) {
      const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
      await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    }
    expect(await rows()).toEqual(before);
    expect(before.law).toMatchObject([{ state: '', validFrom: parseDay('2025-11-21'), value: { percent: 50 } }]);
  });
});

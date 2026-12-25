import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BillingCycle, Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = ['20270724040000_hr_pay_inputs', '20270724041000_hr_part_unpaid_days', '20270724042000_hr_payslip_hash', '20270724043000_hr_payslip_line_facts'];

/** What is typed for a month, and what a payslip keeps of its lines, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('The month of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Input = Partial<Prisma.HrPayInputUncheckedCreateInput>;
  type Line = Partial<Prisma.PayslipLineUncheckedCreateInput>;

  /** With one person, a bonus part and a payslip, and what makes a row of each table. */
  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `MO${tag}${++seq}`, companyName: `Month ${tag} ${seq}` } });
    companies.push(companyId);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
    const part = (more: Partial<Prisma.SalaryComponentUncheckedCreateInput> = {}) => prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Part', ...more } });
    const { id: componentId } = await part({ kind: 'BONUS', wageGroup: 'ALLOWANCE' });
    const run = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL' } });
    const { id: payslipId } = await prisma.payslip.create({ data: { runId: run.id, companyId, employeeId, forYear: 2027, forMonth: 1 } });
    const typed = { companyId, employeeId, month: parseDay('2027-01-01'), reason: 'Festival', enteredById: randomUUID(), enteredAt: new Date() };
    return {
      companyId, employeeId, componentId, payslipId, part,
      input: (more: Input) => prisma.hrPayInput.create({ data: { ...typed, kind: 'EARNING', key: randomUUID(), ...more } }),
      line: (more: Line) => prisma.payslipLine.create({ data: { payslipId, name: 'Line', type: 'EARNING', amount: 100, ...more } }),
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
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('the database refuses an input that breaks a rule', async () => {
    const { componentId, input } = await company();
    const [value, number, component] = ['value', 'number', 'component'].map((name) => `hr_pay_inputs_${name}_check`);
    const bonus = { kind: 'EARNING', componentId, amount: 500 } as const;
    const bad: [string, string, Input][] = [
      ['from the 2nd on', 'hr_pay_inputs_month_check', { ...bonus, month: parseDay('2027-01-02') }],
      ['before October 2026', 'hr_pay_inputs_month_check', { ...bonus, month: parseDay('2026-09-01') }],
      ['taken out by nobody', 'hr_pay_inputs_taken_out_check', { ...bonus, takenOutAt: new Date() }],
      ['taken out at no time', 'hr_pay_inputs_taken_out_check', { ...bonus, takenOutById: randomUUID() }],
      ['an earning without its part', component, { ...bonus, componentId: null }],
      ['days with a part', component, { kind: 'UNPAID_DAYS', number: 1, componentId }],
      ['arrears with a part', component, { kind: 'ARREARS_BY_HAND', amount: 1, componentId }],
      ['an earning without an amount', value, { ...bonus, amount: null }],
      ['an earning of 0', value, { ...bonus, amount: 0 }],
      ['an earning with a number', value, { ...bonus, number: 1 }],
      ['days without a number', value, { kind: 'UNPAID_DAYS' }],
      ['days with an amount', value, { kind: 'UNPAID_DAYS', number: 1, amount: 1 }],
      ['less than 0 hours', number, { kind: 'HOURS', number: -1 }],
      ['too many hours', number, { kind: 'HOURS', number: 744.01 }],
      ['no extra hours', number, { kind: 'EXTRA_HOURS', number: 0 }],
      ['half a holiday', number, { kind: 'HOLIDAYS_WORKED', number: 1.5 }],
      ['a quarter of an unpaid day', number, { kind: 'UNPAID_DAYS', number: 0.75 }],
      ['no unpaid day', number, { kind: 'UNPAID_DAYS', number: 0 }],
      ['too many free days', number, { kind: 'FREE_DAYS', number: 31.5 }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(input(more))]).toEqual([what, rule]);

    const good: Input[] = [
      bonus, bonus, { kind: 'ARREARS_BY_HAND', amount: 0.01 }, { kind: 'HOURS', number: 0 }, { kind: 'EXTRA_HOURS', number: 0.01 }, { kind: 'HOLIDAYS_WORKED', number: 31 },
      { kind: 'UNPAID_DAYS', number: 0.5 }, { kind: 'FREE_DAYS', number: 31 },
    ];
    for (const more of good) expect([more, await refusedBy(input(more))]).toEqual([more, 'written']);
  });

  it('of each number one counts for a person and month, and the same request adds one row', async () => {
    const { input } = await company();
    const days = (more: Input = {}) => input({ kind: 'UNPAID_DAYS', number: 2, ...more });
    const { id, key } = await days();
    await expect(days()).rejects.toMatchObject({ code: 'P2002' });
    await days({ month: parseDay('2027-02-01') });
    await days(takenOut());
    await prisma.hrPayInput.update({ where: { id }, data: takenOut() });
    await days();
    await expect(days({ month: parseDay('2027-03-01'), key })).rejects.toMatchObject({ code: 'P2002' });
  });

  it('only an earning with a kind can stay whole on unpaid days', async () => {
    const { part } = await company();
    const reduced = 'salary_components_reduced_check';
    expect(await part()).toMatchObject({ reducedForUnpaid: true });
    expect(await refusedBy(part({ reducedForUnpaid: false }))).toBe(reduced);
    expect(await refusedBy(part({ reducedForUnpaid: false, type: 'DEDUCTION', kind: 'UNION' }))).toBe(reduced);
    expect(await refusedBy(part({ reducedForUnpaid: false, kind: 'TRAVEL', wageGroup: 'ALLOWANCE' }))).toBe('written');
  });

  it('a line of a payslip says all of what it comes from, or nothing', async () => {
    const { componentId, input, line } = await company();
    const { id: inputId } = await input({ componentId, amount: 500 });
    const [source, ofInput] = ['payslip_lines_source_check', 'payslip_lines_input_check'];
    const bad: [string, string, Line][] = [
      ['a kind alone', source, { kind: 'BASIC' }],
      ['a source alone', source, { source: 'PAY' }],
      ['numbers alone', source, { detail: { of: 'MONTH' } }],
      ['typed on the payslip', source, { kind: 'BASIC', source: 'PAY', isManual: true }],
      ['typed for the month, without the input', ofInput, { kind: 'BONUS', source: 'INPUT' }],
      ['the input of a line from the pay', ofInput, { kind: 'BONUS', source: 'PAY', inputId }],
      ['the input of a line of before', ofInput, { inputId }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(line(more))]).toEqual([what, rule]);
    const good: Line[] = [{}, { isManual: true }, { kind: 'BONUS', source: 'INPUT', inputId }, { kind: 'EXTRA_TIME', source: 'RULE', detail: { of: 'EXTRA' } }];
    for (const more of good) expect([more, await refusedBy(line(more))]).toEqual([more, 'written']);
  });

  it('a part or an input that is used stays, and goes with the whole company', async () => {
    const { companyId, componentId, input, line } = await company();
    const { id: inputId } = await input({ componentId, amount: 500 });
    await line({ kind: 'BONUS', source: 'INPUT', inputId });
    expect(await refusedBy(prisma.salaryComponent.delete({ where: { id: componentId } }))).toBe('hr_pay_inputs_component_id_fkey');
    expect(await refusedBy(prisma.hrPayInput.delete({ where: { id: inputId } }))).toBe('payslip_lines_input_id_fkey');
    await prisma.payrollRun.deleteMany({ where: { companyId } });
    await deleteTestCompanies(prisma, [companyId]);
    expect(await prisma.hrPayInput.count({ where: { companyId } })).toBe(0);
  });

  it('an older server goes on writing parts and lines, and running the migrations again changes nothing', async () => {
    const { companyId, componentId, payslipId, input } = await company();
    await input({ componentId, amount: 500 });
    const [part, line] = [randomUUID(), randomUUID()];
    // That server knows none of the new columns.
    await prisma.$executeRaw`INSERT INTO salary_components (id, company_id, code, name, updated_at) VALUES (${part}::uuid, ${companyId}::uuid, 'OLD', 'Basic pay', now())`;
    await prisma.$executeRaw`INSERT INTO payslip_lines (id, payslip_id, component_id, name, type, amount) VALUES (${line}::uuid, ${payslipId}::uuid, ${part}::uuid, 'Basic pay', 'EARNING', 100)`;
    const rows = async () => ({
      part: await prisma.salaryComponent.findUniqueOrThrow({ where: { id: part } }), line: await prisma.payslipLine.findUniqueOrThrow({ where: { id: line } }),
      payslip: await prisma.payslip.findUniqueOrThrow({ where: { id: payslipId } }), inputs: await prisma.hrPayInput.findMany({ where: { companyId } }),
    });
    const before = await rows();
    expect(before.part.reducedForUnpaid).toBe(true);
    expect(before.line).toMatchObject({ kind: null, source: null, inputId: null, detail: null });
    expect(before.payslip.calcHash).toBeNull();
    expect(formatDay(before.inputs[0].month)).toBe('2027-01-01');
    for (const name of MIGRATIONS) {
      const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
      await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    }
    expect(await rows()).toEqual(before);
  });

  it('another company neither reads nor writes what was typed', async () => {
    const [a, b] = [await company(), await company()];
    const { id } = await b.input({ componentId: b.componentId, amount: 500 });
    const as = <T>(companyId: string, work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    const seen = () => prisma.hrPayInput.count({ where: { id } });
    expect([await as(a.companyId, seen), await as(b.companyId, seen)]).toEqual([0, 1]);
    expect(await as(a.companyId, () => prisma.hrPayInput.updateMany({ where: { id }, data: takenOut() }))).toEqual({ count: 0 });
    await expect(as(a.companyId, () => b.input({ componentId: b.componentId, amount: 1 }))).rejects.toThrow(/row-level security/);
  });
});

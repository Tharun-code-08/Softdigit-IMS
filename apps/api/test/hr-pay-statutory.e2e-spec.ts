import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type HrEsiCoverKind, type HrPayInputKind, type HrPfCoverKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HiddenPayService } from '../src/modules/payroll/hidden-pay.service';
import type { fullRun } from '../src/modules/payroll/month/full-run';
import { calcHash } from '../src/modules/payroll/month/month-lines';
import { loadMonth } from '../src/modules/payroll/month/month.loader';
import type { NewPayInputDto } from '../src/modules/payroll/month/pay-inputs.dto';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { personMonth } from '../src/modules/payroll/month/person-month';
import { isNumberKind } from '../src/modules/payroll/month/typed-inputs';
import { monthOf } from '../src/modules/payroll/month-pay';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { monthStart } from '../src/modules/payroll/pay-months';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { payReady, setCovers, startedFrom } from './helpers/pay-ready';

const MIGRATIONS = ['20270724050000_hr_statutory_kinds', '20270724051000_hr_statutory', '20270724052000_hr_payslip_statutory', '20270724053000_hr_payslip_line_groups', '20270724054000_hr_missed_pf', '20270724055000_hr_owed_run',
  // The one before it makes the check of what is typed as it was then, and the tests after this one need that of now.
  '20270724122000_hr_hold_input'];

/** PF, ESI and the deductions of a month: what the database keeps of them, and what a run makes of them (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('PF, ESI and the deductions of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  let queries: ReturnType<typeof countQueries>;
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
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    // The switches are those of the database.
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    inputs = new PayInputsService(prisma, audit, office);
    hiddenPay = new HiddenPayService(prisma, payroll, office, audit);
    history = new HrHistoryService(prisma, office);
  });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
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

  describe('with the new payroll', () => {
    type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; admin: RequestUser; basic: string };
    type FullRun = Awaited<ReturnType<typeof fullRun>>;
    const [OCTOBER, NOVEMBER, DECEMBER] = ['2026-10', '2026-11', '2026-12'];
    beforeEach(() => {
      // Only the clock: the database driver needs its timers.
      jest.useFakeTimers({ now: new Date('2026-12-28T06:30:00.000Z'), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    });
    afterEach(() => { jest.useRealTimers(); });

    async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const { id, email } = await prisma.user.create({ data: { name, email: `st-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
      await prisma.companyMembership.create({ data: { userId: id, companyId, roleId } });
      return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], ...marks };
    }
    /** Registered for PF and ESI since October 2026, with a new payroll that makes the runs from a month on. */
    async function payCompany(firstMonth: string | null = OCTOBER): Promise<Own> {
      const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
      const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `ST${tag}${++seq}`, companyName: `Statutory ${tag} ${seq}` } });
      companies.push(companyId);
      const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
      const READS = { permissions: ['employee:read', 'payroll:read'] };
      const [accountant, admin] = [await login(companyId, 'Kavin', RoleName.ACCOUNTANT, READS), await login(companyId, 'Arun', RoleName.ADMIN, READS)];
      const shop = await prisma.shop.create({ data: { companyId, shopNumber: `ST-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `st-${tag.toLowerCase()}-${seq}@e2e.local` } });
      const { basic } = await payReady(prisma, flags, { companyId, shopId: shop.id, userId: owner.id });
      if (firstMonth) await startedFrom(prisma, companyId, firstMonth);
      return { companyId, shopId: shop.id, owner, hr, accountant, admin, basic: basic.id };
    }
    /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of what is stored. */
    const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
      jest.setSystemTime(Date.now() + 1);
      return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
    };
    const partOf = async ({ companyId }: Own, name: string, more: Partial<Prisma.SalaryComponentUncheckedCreateInput>) => (await prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name, ...more } })).id;
    const DAMAGE = { type: 'DEDUCTION', kind: 'DAMAGE' } as const;
    const TRAVEL = { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' } as const;
    const setPay = (of: Own, employeeId: string, componentId: string, amount: number, effectiveFrom = '2026-01-01') =>
      as(of, () => payroll.addStructureLine(of.owner, employeeId, { componentId, amount, effectiveFrom, reason: 'As agreed' }));
    type Covers = { pf?: HrPfCoverKind; esi?: HrEsiCoverKind };
    const decide = ({ companyId, owner }: Own, employeeId: string, month: string, { pf = 'PF_AND_PENSION', esi = 'IN' }: Covers = {}) => setCovers(prisma, { companyId, userId: owner.id, employeeId }, month, { pf, esi });
    /** Somebody with basic pay, about whom it is decided from October on. */
    const paid = async (of: Own, name: string, amount: number, covers: Covers = {}, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
      const { id } = await prisma.employee.create({ data: { companyId: of.companyId, shopId: of.shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } });
      await setPay(of, id, of.basic, amount);
      await decide(of, id, OCTOBER, covers);
      return id;
    };

    type More = Partial<NewPayInputDto> & { user?: RequestUser };
    const add = (of: Own, employeeId: string, kind: HrPayInputKind, { user = of.owner, ...more }: More = {}) => as(of, () => inputs.add(user, { employeeId, month: NOVEMBER, kind, key: randomUUID(), reason: 'As told', ...more }));
    const type = (of: Own, employeeId: string, kind: HrPayInputKind, value: string, more: More = {}) => add(of, employeeId, kind, { ...(isNumberKind(kind) ? { number: value, replaces: null } : { amount: value }), ...more });
    const typedIn = async (of: Own, month = NOVEMBER, user = of.owner) => (await as(of, () => inputs.list(user, month))).people;
    const missedOf = async (of: Own, employeeId: string, month = NOVEMBER) => (await typedIn(of, month)).find(({ employee }) => employee.id === employeeId)!.missedPf;
    const calculate = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.generate(user, runId));
    /** A new run of a month, calculated. */
    const runOf = async (of: Own, month = NOVEMBER) => {
      const { id } = await as(of, () => payroll.createRun(of.owner, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }));
      await calculate(of, id);
      return id;
    };
    const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
    const payslipOf = async (of: Own, runId: string, employeeId: string, user = of.owner) => (await read(of, runId, user)).payslips.find((payslip) => payslip.employeeId === employeeId)!;
    const deductionsOf = ({ lines }: FullRun['payslips'][number]) => lines.filter((line) => line.type === 'DEDUCTION').map(({ name, amount }) => `${name} ${amount}`);
    const setStatus = (id: string, status: 'DRAFT' | 'REVIEW' | 'PAID') => prisma.payrollRun.update({ where: { id }, data: { status } });
    const hide = (of: Own, employeeId: string) => as(of, () => hiddenPay.set(of.owner, employeeId, { hidden: true }));
    /** Status with the code or the named field of a refusal, or 'done'. */
    const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
      if (!error.getStatus) throw error;
      const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
      return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
    });
    const sentence = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => error.message);
    const story = async (of: Own) => (await as(of, () => history.list(of.owner, { kind: 'pay', take: 100 }))).data.reverse().filter(({ action }) => action.startsWith('PAY_INPUT'))
      .map(({ action, changes }) => `${action}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}`);

    /** Five people of November 2026, each with other deductions. */
    async function five(of: Own) {
      const [house, travel] = [await partOf(of, 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' }), await partOf(of, 'Travel', TRAVEL)];
      const damage = await partOf(of, 'Damage', DAMAGE);
      const asha = await paid(of, 'Asha', 14_000);
      await setPay(of, asha, house, 6_000);
      await setPay(of, asha, travel, 2_000);
      const bala = await paid(of, 'Bala', 40_000, { esi: 'OUT' });
      const chitra = await paid(of, 'Chitra', 90, {}, { payType: 'HOURLY' });
      const devi = await paid(of, 'Devi', 18_000);
      const esha = await paid(of, 'Esha', 18_000, { pf: 'PF_ONLY' });
      await type(of, asha, 'UNPAID_DAYS', '2');
      await type(of, bala, 'UNPAID_DAYS', '3');
      for (const [kind, number] of [['HOURS', '176'], ['EXTRA_HOURS', '4'], ['FREE_DAYS', '5'], ['HOLIDAYS_WORKED', '1']] as const) await type(of, chitra, kind, number);
      await type(of, devi, 'DEDUCTION', '8000', { componentId: damage, reason: 'Broke a scale, and agreed' });
      await type(of, esha, 'COURT_ORDER', '2000');
      await type(of, esha, 'INCOME_TAX', '500');
      return { asha, bala, chitra, devi, esha, damage, travel };
    }

    it('November of five people to the paisa, with what the company pays on top, and calculated again the same', async () => {
      const own = await payCompany(NOVEMBER);
      const { asha } = await five(own);
      const runId = await runOf(own);
      const first = await read(own, runId);
      expect(first).toMatchObject({ grossTotal: '113413.34', deductionsTotal: '21033.00', netTotal: '92380.34', employeeCount: 5, notCalculated: [], outOfDate: false });
      expect(Object.fromEntries(first.payslips.map((payslip) => [payslip.employee.name, [payslip.net, ...deductionsOf(payslip)]]))).toEqual({
        Asha: ['18866.34', 'PF 1568.00', 'ESI 99.00'],
        Bala: ['33000.00', 'PF 3000.00'],
        Chitra: ['18309.00', 'PF 2419.00', 'ESI 152.00'],
        Devi: ['9000.00', 'PF 2160.00', 'ESI 135.00', 'Damage 6705.00'],
        Esha: ['13205.00', 'PF 2160.00', 'ESI 135.00', 'Income tax 500.00', 'Court order 2000.00'],
      });
      expect(first.employer).toEqual({ pf: '4958.00', pension: '6349.00', insurance: '471.00', esi: '2251.00', welfareFund: '0.00', missedPf: '0.00', pfAdmin: '500.00', total: '14529.00' });
      const ofAsha = first.payslips.find(({ employeeId }) => employeeId === asha)!;
      expect(ofAsha).toMatchObject({
        employer: { pf: '480.00', pension: '1088.00', insurance: '65.00', esi: '425.00', welfareFund: '0.00', missedPf: '0.00', total: '2058.00' },
        wages: { full: '13066.67', allowance: '7466.67', percent: 50, above: '0.00', counted: '13066.67' }, notes: [],
      });
      expect(ofAsha.lines.map(({ wageGroup }) => wageGroup)).toEqual(['FULL', 'ALLOWANCE', 'ALLOWANCE', null, null]);
      expect(ofAsha.lines.slice(3).map(({ detail }) => detail)).toEqual([{ of: 'PF', percent: 12, wages: '13067.00', on: 'WAGES' }, { of: 'ESI', percent: 0.75, wages: '13066.67' }]);
      expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ wageMethod: 'CASH_PAY_1', pfAdmin: new Prisma.Decimal(500) });
      expect((await prisma.payslipStatutory.findFirstOrThrow({ where: { payslip: { runId, employeeId: asha } } })).law).toEqual({
        WAGES_ALLOWANCES: '2025-11-21', DEDUCTIONS_LIMIT: '2025-11-21', PF_CEILING: '2026-09-17', PF_RATE: '2025-11-21', PF_PENSION: '2026-06-29', PF_INSURANCE: '2026-06-29', ESI_RATE: '2026-05-08', ESI_NO_SHARE: '2026-11-21',
      });

      await Promise.all([calculate(own, runId), calculate(own, runId, own.hr)]);
      const again = await read(own, runId);
      const withoutLineIds = ({ payslips }: FullRun) => payslips.map(({ lines, ...payslip }) => ({ ...payslip, lines: lines.map(({ id: _id, ...line }) => line) }));
      expect(withoutLineIds(again)).toEqual(withoutLineIds(first));
      expect(again.employer).toEqual(first.employer);
      expect(await prisma.payslipStatutory.count({ where: { payslip: { runId } } })).toBe(5);
    });

    it('a deduction that was typed first gets room first, and what did not fit stays on the payslip', async () => {
      const own = await payCompany(NOVEMBER);
      const [damage, union] = [await partOf(own, 'Damage', DAMAGE), await partOf(own, 'Union fee', { type: 'DEDUCTION', kind: 'UNION' })];
      const devi = await paid(own, 'Devi', 18_000);
      await type(own, devi, 'DEDUCTION', '8000', { componentId: damage });
      await setPay(own, devi, union, 100);
      const { lines } = await payslipOf(own, await runOf(own), devi);
      expect(lines.slice(-2)).toMatchObject([
        { name: 'Damage', amount: '6705.00', detail: { of: 'CUT', asked: '8000.00', left: '1295.00', percent: 50 } }, { name: 'Union fee', amount: '0.00', detail: { of: 'CUT', asked: '100.00', left: '100.00', percent: 50 } },
      ]);
    });

    it('somebody whose amounts do not fit into a payslip is named, and all others are paid', async () => {
      const own = await payCompany(NOVEMBER);
      const [asha, bala] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 7_000_000)];
      await type(own, bala, 'HOURS', '0.01', { month: DECEMBER });
      await type(own, bala, 'EXTRA_HOURS', '744', { month: DECEMBER });
      const { payslips, notCalculated } = await read(own, await runOf(own, DECEMBER));
      expect(payslips.map(({ employeeId }) => employeeId)).toEqual([asha]);
      expect(notCalculated).toMatchObject([{ employeeId: bala, reason: 'INPUT_DOES_NOT_FIT', text: 'The amounts for December 2026 are too large for a payslip. Look at the hours and amounts that are typed.' }]);
    });

    describe('over the months', () => {
      /** Whether everybody in a run gets the same payslip when it is worked out again for this run, whatever its status is. */
      async function isSameAgain({ companyId }: Own, runId: string, month: string) {
        const { rules, people, ...company } = await loadMonth(prisma, companyId, monthStart(month), { runId });
        const hashes = new Map<string, string>();
        for (const person of people) {
          const result = personMonth(person, company, monthOf(monthStart(month)));
          if (result && 'lines' in result) hashes.set(person.id, calcHash(rules!, result.lines, result.statutory));
        }
        const stored = await prisma.payslip.findMany({ where: { runId }, select: { employeeId: true, calcHash: true } });
        return stored.length > 0 && stored.every(({ employeeId, calcHash: hash }) => hashes.get(employeeId) === hash);
      }

      it('what October left over is taken first in November, and once; without the row November is out of date', async () => {
        const own = await payCompany();
        const [damage, union] = [await partOf(own, 'Damage', DAMAGE), await partOf(own, 'Union fee', { type: 'DEDUCTION', kind: 'UNION' })];
        const devi = await paid(own, 'Devi', 18_000);
        await type(own, devi, 'DEDUCTION', '8000', { componentId: damage, month: OCTOBER });
        const october = await runOf(own, OCTOBER);
        expect(deductionsOf(await payslipOf(own, october, devi))).toEqual(['PF 2160.00', 'ESI 135.00', 'Damage 6705.00']);
        await setStatus(october, 'REVIEW');
        const { id: owedId } = await prisma.hrOwed.create({ data: { companyId: own.companyId, employeeId: devi, kind: 'OTHER', month: parseDay('2026-10-01'), componentId: damage, amount: 1_295, runId: october, madeAt: new Date() } });
        expect(await isSameAgain(own, october, OCTOBER)).toBe(true);

        await type(own, devi, 'DEDUCTION', '100', { componentId: union });
        const november = await runOf(own);
        const inNovember = await payslipOf(own, november, devi);
        expect([inNovember.net, ...deductionsOf(inNovember)]).toEqual(['14310.00', 'PF 2160.00', 'ESI 135.00', 'Damage 1295.00', 'Union fee 100.00']);
        expect(inNovember.lines.at(-2)).toMatchObject({ source: 'OWED', owedId, detail: { of: 'OWED', month: OCTOBER, open: '1295.00', left: '0.00' } });
        // Two drafts can both take it.
        const december = await runOf(own, DECEMBER);
        expect(deductionsOf(await payslipOf(own, december, devi))).toContain('Damage 1295.00');

        await setStatus(november, 'REVIEW');
        expect(await isSameAgain(own, november, NOVEMBER)).toBe(true);
        expect((await read(own, december)).outOfDate).toBe(true);
        await calculate(own, december);
        expect(deductionsOf(await payslipOf(own, december, devi))).toEqual(['PF 2160.00', 'ESI 135.00']);

        await setStatus(november, 'DRAFT');
        await prisma.hrOwed.delete({ where: { id: owedId } });
        const without = await read(own, november);
        expect(without.outOfDate).toBe(true);
        expect(without.payslips[0].lines.at(-2)).toMatchObject({ name: 'Damage', amount: '1295.00', source: 'OWED', owedId: null });
      });

      it('PF that a finished month lacks can be typed once, for the company or with the consent for the employee', async () => {
        const own = await payCompany();
        const OUT = { pf: 'OUT', esi: 'OUT' } as const;
        const [kiran, lata] = [await paid(own, 'Kiran', 18_000, OUT), await paid(own, 'Lata', 18_000, OUT)];
        const october = await runOf(own, OCTOBER);
        await prisma.hrPfCover.updateMany({ where: { companyId: own.companyId }, data: { cover: 'PF_AND_PENSION' } });
        const missed = (employeeId: string, more: More = {}) => add(own, employeeId, 'PF_MISSED', { missedMonth: OCTOBER, paidBy: 'COMPANY', consentReference: null, ...more });
        // A draft is not finished.
        expect(await missedOf(own, kiran)).toEqual([]);
        expect(await sentence(missed(kiran))).toBe('Nothing is missing for PF of October 2026.');
        await setStatus(october, 'REVIEW');

        expect(await missedOf(own, kiran)).toEqual([{ month: OCTOBER, employee: '2160.00', company: '2250.00' }]);
        expect(await sentence(missed(kiran, { missedMonth: '2025-10' }))).toBe('Choose one of the last 12 months.');
        for (const missedMonth of ['2025-11', NOVEMBER, DECEMBER]) expect(await refusal(missed(kiran, { missedMonth }))).toBe('400 missedMonth');
        expect(await refusal(missed(kiran, { consentReference: 'PF/12' }))).toBe('400 consentReference');
        const sent = { key: randomUUID() };
        const typed = await missed(kiran, sent);
        expect(typed).toMatchObject({ kind: 'PF_MISSED', amount: null, number: null, missedMonth: OCTOBER, paidBy: 'COMPANY', consentReference: null });
        expect(await missed(kiran, sent)).toEqual(typed);
        expect(await refusal(missed(kiran, { ...sent, paidBy: 'EMPLOYEE', consentReference: 'PF/12' }))).toBe('409 KEY_USED');
        expect(await sentence(missed(kiran))).toBe('PF of October 2026 is typed for this month already. Take it out first.');
        expect(await missedOf(own, kiran)).toEqual([]);
        const both = await Promise.all([own.owner, own.hr].map((user) => refusal(missed(lata, { paidBy: 'EMPLOYEE', consentReference: 'PF/12', user }))));
        expect(both.sort()).toEqual(['409 ALREADY_TYPED', 'done']);
        expect(await story(own)).toEqual([
          'PAY_INPUT_ADDED: month - > 2026-11, missedMonth - > 2026-10, paidBy - > COMPANY', 'PAY_INPUT_ADDED: month - > 2026-11, missedMonth - > 2026-10, paidBy - > EMPLOYEE, consent - > PF/12',
        ]);

        const november = await runOf(own);
        const [ofKiran, ofLata] = [await payslipOf(own, november, kiran), await payslipOf(own, november, lata)];
        expect([ofKiran.net, ...deductionsOf(ofKiran)]).toEqual(['15840.00', 'PF 2160.00', 'PF of October 2026 0.00']);
        expect([ofLata.net, ...deductionsOf(ofLata)]).toEqual(['13680.00', 'PF 2160.00', 'PF of October 2026 2160.00']);
        expect([ofKiran, ofLata].map(({ employer }) => [employer?.missedPf, employer?.total])).toEqual([['4410.00', '6660.00'], ['2250.00', '4500.00']]);

        const december = await runOf(own, DECEMBER);
        expect(await missedOf(own, kiran, DECEMBER)).toHaveLength(1);
        await missed(kiran, { month: DECEMBER });
        await setStatus(november, 'REVIEW');
        expect(await isSameAgain(own, november, NOVEMBER)).toBe(true);
        expect(await missedOf(own, lata, DECEMBER)).toEqual([]);
        await calculate(own, december);
        expect((await read(own, december)).notCalculated).toMatchObject([{ employeeId: kiran, reason: 'INPUT_DOES_NOT_FIT', text: 'PF of October 2026 is typed, but nothing is missing for that month any more. Take it out.' }]);
        const { id } = await prisma.hrPayInput.findFirstOrThrow({ where: { employeeId: kiran, month: monthStart(DECEMBER) } });
        await as(own, () => inputs.takeOut(own.owner, id));
        expect((await story(own)).at(-1)).toBe('PAY_INPUT_TAKEN_OUT: month 2026-12 > -, missedMonth 2026-10 > -, paidBy COMPANY > -');
      });
    });

    it('a draft from before there were PF and ESI is read as it is, and is out of date also for somebody in neither', async () => {
      const own = await payCompany(NOVEMBER);
      await paid(own, 'Asha', 18_000, { pf: 'OUT', esi: 'OUT' });
      const runId = await runOf(own);
      await prisma.payslipStatutory.deleteMany({ where: { payslip: { runId } } });
      await prisma.payslipLine.updateMany({ where: { payslip: { runId } }, data: { wageGroup: null } });
      await prisma.payslip.updateMany({ where: { runId }, data: { calcHash: '0'.repeat(64) } });
      await prisma.payrollRun.update({ where: { id: runId }, data: { wageMethod: null, pfAdmin: 0 } });
      expect(await read(own, runId)).toMatchObject({ outOfDate: true, employer: null, payslips: [{ net: '18000.00', employer: null, wages: null, lines: [{ wageGroup: null }] }] });
      await calculate(own, runId);
      const none = '0.00';
      // Without anybody in PF the company still pays the smallest charge.
      expect(await read(own, runId)).toMatchObject({ outOfDate: false, employer: { pf: none, esi: none, pfAdmin: '75.00', total: '75.00' }, payslips: [{ net: '18000.00', wages: { counted: '18000.00' }, lines: [{ wageGroup: 'FULL' }] }] });
    });

    it('nobody is paid by such a run, and a draft is sent for review by nobody who does not see bank and ID numbers', async () => {
      const own = await payCompany(NOVEMBER);
      const asha = await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      const { id: payslipId, net } = await payslipOf(own, runId, asha);
      expect(net).toBe('15705.00');
      const steps: (() => Promise<unknown>)[] = [
        () => payroll.review(own.owner, runId), () => payroll.approve(own.owner, runId, { expectedNetTotal: net }), () => payroll.returnToDraft(own.owner, runId, { reason: 'Once more' }),
        () => payroll.pay(own.owner, runId, { expectedNetTotal: net, paymentReference: 'B-1', paymentDate: '2026-12-28' }), () => payroll.exportRun(own.owner, runId),
        () => payroll.addPayslipLine(own.owner, payslipId, { name: 'Gift', amount: 5 }),
      ];
      const answers: string[] = [];
      for (const step of steps) answers.push(await refusal(as(own, step)));
      expect(answers).toEqual(['403 PEOPLE_READ_ONLY', '409 RUN_STATUS_CHANGED', '409 RUN_STATUS_CHANGED', '409 USE_PAYMENTS', '409 RUN_STATUS_CHANGED', '409 USE_INPUTS']);
      expect(await read(own, runId)).toMatchObject({ status: 'DRAFT', netTotal: net });
    });

    describe('who hears what', () => {
      it('others than the Owner and HR read no note about ESI', async () => {
        const own = await payCompany();
        const asha = await paid(own, 'Asha', 18_000, { pf: 'OUT', esi: 'OUT' });
        await decide(own, asha, NOVEMBER);
        await type(own, asha, 'COURT_ORDER', '7000');
        const runId = await runOf(own);
        const about = { link: `/hr/employees/${asha}?tab=salary`, code: 'COVER_CHANGED' };
        const half = { code: 'OVER_HALF', text: '₹9,295 of PF, ESI, tax and court orders are taken in full. That is more than 50% of the pay, so nothing else is taken.', link: `/hr/payroll/runs/2026-11?part=Inputs&open=${asha}` };
        const [pf, esi] = ['PF', 'ESI'].map((what) => ({ ...about, text: `In ${what} from this month on.` }));
        const notesFor = async (user: RequestUser) => (await payslipOf(own, runId, asha, user)).notes;
        for (const user of [own.owner, own.hr]) expect(await notesFor(user)).toEqual([half, pf, esi]);
        for (const user of [own.accountant, own.admin]) expect(await notesFor(user)).toEqual([half, pf]);
        // Whoever says yes to the run reads them too. Once it is approved they are over.
        await setStatus(runId, 'REVIEW');
        expect(await notesFor(own.owner)).toEqual([half, pf, esi]);
        await setStatus(runId, 'PAID');
        expect(await notesFor(own.owner)).toEqual([]);
      });

      it('whoever reads payslips gets the whole part of the company, also ESI without a share of the employee', async () => {
        const own = await payCompany(NOVEMBER);
        const asha = await paid(own, 'Asha', 4_576);
        const runId = await runOf(own);
        const paidOnTop = { pf: '168.00', pension: '381.00', insurance: '23.00', esi: '149.00', welfareFund: '0.00', missedPf: '0.00' };
        for (const user of [own.owner, own.hr, own.accountant, own.admin]) {
          const run = await read(own, runId, user);
          expect([run.employer, run.payslips[0].employer]).toEqual([{ ...paidOnTop, pfAdmin: '500.00', total: '1221.00' }, { ...paidOnTop, total: '721.00' }]);
          expect(deductionsOf(await payslipOf(own, runId, asha, user))).toEqual(['PF 549.00']);
          // Which law was used would say why.
          expect(JSON.stringify(run)).not.toMatch(/ESI_|onlyHr|"law"/);
        }
      });

      it('others are not told whether it is PF or ESI that is not decided', async () => {
        const own = await payCompany(NOVEMBER);
        const [asha, bala] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 18_000)];
        await prisma.hrPfCover.deleteMany({ where: { employeeId: asha } });
        await prisma.hrEsiCover.deleteMany({ where: { employeeId: bala } });
        const runId = await runOf(own);
        const textsFor = async (user: RequestUser) => (await read(own, runId, user)).notCalculated.map(({ reason, text }) => [reason, text]);
        for (const user of [own.owner, own.hr]) expect(await textsFor(user)).toEqual([['NOT_DECIDED', 'Nobody has decided yet whether Asha is in PF.'], ['NOT_DECIDED', 'Nobody has decided yet whether Bala is in ESI.']]);
        const told = (name: string) => ['NOT_DECIDED', `Something about ${name} is not decided yet. The Owner and HR see what it is.`];
        for (const user of [own.accountant, own.admin]) expect(await textsFor(user)).toEqual([told('Asha'), told('Bala')]);
      });

      it('a run with hidden pay in it has no sum and no admin charge for others, and nobody is told how many people it is about', async () => {
        const own = await payCompany(NOVEMBER);
        const boss = await paid(own, 'Boss', 150_000, { esi: 'OUT' });
        await prisma.hrPfCover.updateMany({ where: { employeeId: boss }, data: { employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY' } });
        await paid(own, 'Asha', 18_000);
        const runId = await runOf(own);
        // 0.5% of 168,000.
        const all = { pf: '16578.00', pension: '3582.00', insurance: '215.00', esi: '585.00', welfareFund: '0.00', missedPf: '0.00', pfAdmin: '840.00', total: '21800.00' };
        expect((await read(own, runId, own.hr)).employer).toEqual(all);
        await setStatus(runId, 'PAID');
        await hide(own, boss);
        for (const user of [own.hr, own.accountant, own.admin]) {
          const run = await read(own, runId, user);
          expect(run).toMatchObject({ grossTotal: null, deductionsTotal: null, netTotal: null, employer: null, employeeCount: 1, ownerOnlyCount: 0, payslips: [{ employer: { total: '2835.00' } }] });
          expect(JSON.stringify(run)).not.toMatch(/Boss|15917\.00|16578\.00|21800\.00|840\.00|150000\.00/);
        }
        expect((await read(own, runId)).employer).toEqual(all);
      });

      it('hidden while the run is a draft, the pay leaves the stored admin charge too', async () => {
        const own = await payCompany(NOVEMBER);
        const boss = await paid(own, 'Boss', 150_000, { esi: 'OUT' });
        await prisma.hrPfCover.updateMany({ where: { employeeId: boss }, data: { employeeOn: 'FULL_PAY' } });
        await paid(own, 'Asha', 18_000);
        const runId = await runOf(own);
        const charge = async () => (await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).pfAdmin.toFixed(2);
        expect(await charge()).toBe('840.00');
        await hide(own, boss);
        expect(await charge()).toBe('500.00');
        expect(await read(own, runId, own.hr)).toMatchObject({ outOfDate: false, employer: { pfAdmin: '500.00', total: '3335.00' } });
      });

      it('how a part counts for PF and ESI is changed by nobody in their own pay, and in hidden pay by the Owner alone', async () => {
        const answers: string[][] = [];
        for (const firstMonth of [null, NOVEMBER]) {
          const own = await payCompany(firstMonth);
          const [travel, food, free] = [await partOf(own, 'Travel', TRAVEL), await partOf(own, 'Food', TRAVEL), await partOf(own, 'Fuel', TRAVEL)];
          await setPay(own, await paid(own, 'Meena', 18_000, {}, { userId: own.hr.id }), travel, 500);
          const boss = await paid(own, 'Boss', 18_000);
          await setPay(own, boss, food, 500);
          await hide(own, boss);
          const count = (id: string, user = own.hr) => refusal(as(own, () => payroll.updateComponent(user, id, { wageGroup: 'FULL' })));
          answers.push([await count(travel), await count(food), await count(free), await count(travel, own.owner), await count(food, own.owner)]);
        }
        expect(answers).toEqual([['done', 'done', 'done', 'done', 'done'], ['403 OWN_RECORD', '403 PAY_HIDDEN', 'done', 'done', 'done']]);
      });

      it('nor for what is typed for a month and stands in no pay, until it is taken out', async () => {
        const own = await payCompany(NOVEMBER);
        const [bonus, gift] = [await partOf(own, 'Bonus', TRAVEL), await partOf(own, 'Gift', TRAVEL)];
        const typed = await type(own, await paid(own, 'Meena', 18_000, {}, { userId: own.hr.id }), 'EARNING', '2000', { componentId: bonus });
        const boss = await paid(own, 'Boss', 18_000);
        await type(own, boss, 'EARNING', '2000', { componentId: gift });
        await hide(own, boss);
        const count = (id: string) => refusal(as(own, () => payroll.updateComponent(own.hr, id, { wageGroup: 'FULL' })));
        expect([await count(bonus), await count(gift)]).toEqual(['403 OWN_RECORD', '403 PAY_HIDDEN']);
        await as(own, () => inputs.takeOut(own.owner, typed.id));
        expect(await count(bonus)).toBe('done');
      });

      it('a first day of the registration that is put right changes the admin charge when the draft is calculated again', async () => {
        const own = await payCompany(NOVEMBER);
        await paid(own, 'Asha', 18_000, { pf: 'OUT', esi: 'OUT' });
        const runId = await runOf(own);
        expect(await read(own, runId)).toMatchObject({ outOfDate: false, employer: { pfAdmin: '75.00' } });
        await prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { pfSince: parseDay('2026-12-01') } });
        await calculate(own, runId);
        expect(await read(own, runId)).toMatchObject({ outOfDate: false, employer: { pfAdmin: '0.00' } });
      });

      it('another company types and reads nothing, and the audit log has no amount and no name', async () => {
        const [own, other] = [await payCompany(NOVEMBER), await payCompany(NOVEMBER)];
        const { esha } = await five(own);
        const runId = await runOf(own);
        for (const work of [() => type(other, esha, 'INCOME_TAX', '1'), () => add(other, esha, 'PF_MISSED', { missedMonth: OCTOBER, paidBy: 'COMPANY' }), () => read(other, runId), () => calculate(other, runId)]) expect(await refusal(work())).toBe('404');
        const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_INPUT' }, select: { newValues: true, oldValues: true } });
        expect(logged.filter(({ newValues }) => /INCOME_TAX|COURT_ORDER/.test(JSON.stringify(newValues)))).toHaveLength(2);
        expect(JSON.stringify(logged)).not.toMatch(/500|2000|8000|Esha|Broke/);
        expect((await story(own)).slice(-2)).toEqual(['PAY_INPUT_ADDED: month - > 2026-11, courtOrder - > 2000.00', 'PAY_INPUT_ADDED: month - > 2026-11, incomeTax - > 500.00']);
      });
    });

    it('200 people with a finished month behind them take as many queries as 3', async () => {
      const own = await payCompany();
      const { companyId } = own;
      const crowd = async (count: number) => {
        const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, employeeCode: `C-${++seq}`, name: `Worker ${seq}` }));
        await prisma.employee.createMany({ data: staff });
        const day = parseDay('2026-01-01');
        await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: own.basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, effectiveFrom: day })) });
        const decided = staff.map(({ id }) => ({ companyId, employeeId: id, month: monthStart(OCTOBER), enteredById: own.owner.id, enteredAt: new Date() }));
        await prisma.hrPfCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'PF_AND_PENSION' as const, employeeOn: 'CEILING' as const, employerOn: 'CEILING' as const })) });
        await prisma.hrEsiCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'IN' as const })) });
      };
      await crowd(3);
      const october = await runOf(own, OCTOBER);
      const november = await runOf(own);
      const works = [() => calculate(own, november), () => read(own, november), () => typedIn(own)];
      const measure = async () => {
        const [counts, seconds]: number[][] = [[], []];
        for (const work of works) {
          const start = performance.now();
          counts.push(await queries.of(work));
          seconds.push((performance.now() - start) / 1000);
        }
        return { counts, seconds };
      };
      await setStatus(october, 'REVIEW');
      await measure();
      const few = await measure();
      await setStatus(october, 'DRAFT');
      await crowd(197);
      await calculate(own, october);
      await setStatus(october, 'REVIEW');
      await measure();
      const many = await measure();
      expect((await read(own, november)).netTotal).toBe('3141000.00');
      expect(many.counts).toEqual(few.counts);
      expect(many.seconds[0]).toBeLessThan(5);
      expect(many.seconds[1]).toBeLessThan(2);
    });
  });
});

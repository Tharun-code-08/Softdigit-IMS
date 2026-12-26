import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { BillingCycle, type HrPayInputKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HiddenPayService } from '../src/modules/payroll/hidden-pay.service';
import type { fullRun } from '../src/modules/payroll/month/full-run';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { isNumberKind } from '../src/modules/payroll/month/typed-inputs';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import { monthStart } from '../src/modules/payroll/pay-months';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { decideCovers, freeFromTax, payReady, setRunStatus, startedFrom, stored } from './helpers/pay-ready';

const MIGRATIONS = ['20270724040000_hr_pay_inputs', '20270724041000_hr_part_unpaid_days', '20270724042000_hr_payslip_hash', '20270724043000_hr_payslip_line_facts'];

/** What is typed for a month, and what a payslip keeps of its lines, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('The month of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let setup: PaySetupService;
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  /** Since a test has set it to 0. */
  let queries = 0;
  /** While a test has set it: what a transaction waits for before it reads payslips. */
  let beforePayslips: (() => Promise<void>) | null = null;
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

  /** Every read runs in a transaction, which first says whose rows it may see. */
  function countQueries() {
    const { connect } = PrismaPg.prototype;
    jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
      const database = await connect.call(this);
      const start = database.startTransaction.bind(database);
      database.startTransaction = async (level) => {
        const tx = await start(level);
        const read = tx.queryRaw.bind(tx);
        // As in a large table. In a small one the database reads all of it, and finds conflicts that it does not find later.
        if (beforePayslips) await tx.executeRaw({ sql: 'SET LOCAL enable_seqscan = off', args: [], argTypes: [] });
        tx.queryRaw = async (sql) => {
          queries += 1;
          if (/FROM "public"\."payslips"/.test(sql.sql)) await beforePayslips?.();
          return read(sql);
        };
        return tx;
      };
      return database;
    });
  }

  /** Two transactions read payslips only once both are there. Where one waits for the end of the other, that goes on after a while. */
  function meetAtPayslips() {
    let here = 0;
    let go = () => undefined as void;
    const both = new Promise<void>((resolve) => { go = resolve; });
    beforePayslips = async () => {
      here += 1;
      if (here === 2) go();
      await Promise.race([both, new Promise((resolve) => { setTimeout(resolve, 300); })]);
    };
  }

  beforeAll(async () => {
    countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    // The switches are those of the database.
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    setup = new PaySetupService(prisma, audit, payroll, new PayrollBooks(payrollPortStub()));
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
      ['less than no unpaid day', number, { kind: 'UNPAID_DAYS', number: -0.5 }],
      ['no free day', number, { kind: 'FREE_DAYS', number: 0 }],
      ['too many free days', number, { kind: 'FREE_DAYS', number: 31.5 }],
    ];
    for (const [what, rule, more] of bad) expect([what, await refusedBy(input(more))]).toEqual([what, rule]);

    const good: Input[] = [
      bonus, bonus, { kind: 'ARREARS_BY_HAND', amount: 0.01 }, { kind: 'HOURS', number: 0 }, { kind: 'EXTRA_HOURS', number: 0.01 }, { kind: 'HOLIDAYS_WORKED', number: 31 },
      { kind: 'UNPAID_DAYS', number: 0.5 }, { kind: 'UNPAID_DAYS', number: 0, month: parseDay('2027-02-01') }, { kind: 'FREE_DAYS', number: 31 },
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

  describe('with the new payroll', () => {
    type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; basic: string; pf: string };
    type FullRun = Awaited<ReturnType<typeof fullRun>>;
    const NOVEMBER = '2026-11';
    const JANUARY = '2027-01';
    /** Noon in India on a day. Only the clock: the database driver needs its timers. */
    const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    beforeEach(() => { at('2026-12-28'); });
    afterEach(() => { jest.useRealTimers(); });

    async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const { id, email } = await prisma.user.create({ data: { name, email: `mo-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
      await prisma.companyMembership.create({ data: { userId: id, companyId, roleId } });
      return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], ...marks };
    }
    /** A company whose new payroll makes the runs from a month on, or that has not started it. */
    async function payCompany(firstMonth: string | null = NOVEMBER): Promise<Own> {
      const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
      const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `MO${tag}${++seq}`, companyName: `Month ${tag} ${seq}` } });
      companies.push(companyId);
      const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
      const accountant = await login(companyId, 'Kavin', RoleName.ACCOUNTANT, { permissions: ['employee:read', 'payroll:read'] });
      const shop = await prisma.shop.create({ data: { companyId, shopNumber: `MO-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `mo-${tag.toLowerCase()}-${seq}@e2e.local` } });
      const parts = await payReady(prisma, flags, { companyId, shopId: shop.id, userId: owner.id }, { registered: false });
      if (firstMonth) await startedFrom(prisma, companyId, firstMonth);
      return { companyId, shopId: shop.id, owner, hr, accountant, basic: parts.basic.id, pf: parts.pf.id };
    }
    /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of what is stored. */
    const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
      jest.setSystemTime(Date.now() + 1);
      return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
    };
    const partOf = async ({ companyId }: Own, name: string, more: Partial<Prisma.SalaryComponentUncheckedCreateInput>) => (await prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name, ...more } })).id;
    const hire = async ({ companyId, shopId }: Own, name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) =>
      (await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } })).id;
    const setPay = (of: Own, employeeId: string, componentId: string, amount: number, effectiveFrom = '2026-01-01') =>
      as(of, async () => stored(await payroll.addStructureLine(of.owner, employeeId, { componentId, amount, effectiveFrom, reason: 'As agreed' })));
    /** Somebody with basic pay. */
    const paid = async (of: Own, name: string, amount: number, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
      const id = await hire(of, name, more);
      await setPay(of, id, of.basic, amount);
      return id;
    };

    type Typed = { month?: string; componentId?: string; replaces?: string | null; user?: RequestUser; key?: string; reason?: string };
    const type = (of: Own, employeeId: string, kind: HrPayInputKind, value: string, { user = of.owner, month = NOVEMBER, key = randomUUID(), reason = 'As told', replaces = null, componentId }: Typed = {}) =>
      as(of, () => inputs.add(user, { employeeId, month, kind, key, reason, componentId, ...(isNumberKind(kind) ? { number: value, replaces } : { amount: value }) }));
    const takeOut = (of: Own, id: string, user = of.owner) => as(of, () => inputs.takeOut(user, id));
    const typedIn = (of: Own, user = of.owner, month = NOVEMBER) => as(of, () => inputs.list(user, month));
    const openRun = async (of: Own, month = NOVEMBER, user = of.owner) => (await as(of, () => payroll.createRun(user, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }))).id;
    const calculate = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.generate(user, runId));
    const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
    const isOut = async (of: Own, runId: string) => (await read(of, runId)).outOfDate;
    /** Status with the code or the named field of a refusal, or 'done'. */
    const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
      if (!error.getStatus) throw error;
      const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
      return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
    });
    const sentence = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => error.message);
    const story = async (of: Own, user = of.owner) => (await as(of, () => history.list(user, { kind: 'pay', take: 100 }))).data.reverse().filter(({ action }) => action.startsWith('PAY_INPUT'))
      .map(({ action, changes, reason }) => `${action}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);

    /** Five people of November 2026, each paid in another way. */
    async function five(of: Own) {
      const [house, travel] = [await partOf(of, 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' }), await partOf(of, 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' })];
      const [bonus, damage] = [await partOf(of, 'Festival bonus', { kind: 'BONUS', wageGroup: 'ALLOWANCE' }), await partOf(of, 'Damage', { type: 'DEDUCTION', kind: 'DAMAGE' })];
      const asha = await paid(of, 'Asha', 22_000);
      const bala = await paid(of, 'Bala', 18_000, { joiningDate: parseDay('2026-11-18') });
      const chitra = await paid(of, 'Chitra', 18_000);
      await setPay(of, chitra, of.basic, 21_000, '2026-11-16');
      const devi = await paid(of, 'Devi', 90, { payType: 'HOURLY' });
      const esha = await paid(of, 'Esha', 14_000);
      await setPay(of, esha, house, 6_000);
      await setPay(of, esha, travel, 2_000);
      const days = (await type(of, asha, 'UNPAID_DAYS', '2')).id;
      await type(of, chitra, 'UNPAID_DAYS', '1');
      for (const [kind, number] of [['HOURS', '176'], ['EXTRA_HOURS', '4'], ['FREE_DAYS', '5'], ['HOLIDAYS_WORKED', '1']] as const) await type(of, devi, kind, number);
      await type(of, esha, 'UNPAID_DAYS', '2');
      await type(of, esha, 'DEDUCTION', '1000', { componentId: damage, reason: 'Broke a scale, and agreed' });
      await type(of, esha, 'EARNING', '5000', { componentId: bonus, reason: 'Pongal' });
      return { asha, bala, chitra, devi, esha, bonus, damage, travel, days };
    }

    describe('the run', () => {
      it('has the payslips of five people to the paisa, and calculated again the same ones', async () => {
        const own = await payCompany();
        await five(own);
        const runId = await openRun(own);
        expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ method: 'FULL', status: 'DRAFT', rules: null });
        expect(await read(own, runId)).toMatchObject({ method: 'FULL', actions: ['generate'], payslips: [], outOfDate: false, notCalculated: [] });
        const totals = { grossTotal: '93596.67', deductionsTotal: '1000.00', netTotal: '92596.67', employeeCount: 5 };
        expect(await calculate(own, runId, own.hr)).toEqual({ created: 5, removed: [], notCalculated: [], payGaps: [], ownerOnlyCount: 0, ...totals });

        const first = await read(own, runId);
        expect(first).toMatchObject({ ...totals, periodYear: 2026, periodMonth: 11, status: 'DRAFT', outOfDate: false, actions: ['generate'], notCalculated: [], payGaps: [], ownerOnlyCount: 0 });
        const byName = Object.fromEntries(first.payslips.map(({ employee, net, lines }) => [employee.name, [net, ...lines.map(({ name, amount }) => `${name} ${amount}`)]]));
        expect(byName).toEqual({
          Asha: ['20533.33', 'Basic pay 20533.33'],
          Bala: ['7800.00', 'Basic pay 7800.00'],
          Chitra: ['18850.00', 'Basic pay 18850.00'],
          Devi: ['20880.00', 'Basic pay 19440.00', 'Extra time 720.00', 'Work on a holiday 720.00'],
          Esha: ['24533.34', 'Basic pay 13066.67', 'House rent 5600.00', 'Travel 1866.67', 'Festival bonus 5000.00', 'Damage 1000.00'],
        });
        const [basic, , , bonus] = first.payslips.find(({ employee }) => employee.name === 'Esha')!.lines;
        expect(basic).toEqual({
          id: expect.any(String), componentId: own.basic, name: 'Basic pay', type: 'EARNING', amount: '13066.67', isManual: false, kind: 'BASIC', source: 'PAY', owedId: null, wageGroup: 'FULL', reason: null, month: null,
          detail: { of: 'MONTH', amounts: [{ from: '2026-11-01', to: '2026-11-30', amount: '14000.00' }], monthDays: 30, employed: { from: '2026-11-01', to: '2026-11-30' }, unpaidDays: '2', reduced: true },
        });
        expect(bonus).toMatchObject({ kind: 'BONUS', source: 'INPUT', reason: 'Pongal', detail: null });
        expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ rules: { DAYS_FROM: 'TYPED' }, wageMethod: 'CASH_PAY_1', pfAdmin: new Prisma.Decimal(0) });
        expect(await prisma.payslip.count({ where: { runId, calcHash: null } })).toBe(0);

        await calculate(own, runId);
        const again = await read(own, runId);
        const withoutLineIds = ({ payslips }: FullRun) => payslips.map(({ lines, ...payslip }) => ({ ...payslip, lines: lines.map(({ id: _id, ...line }) => line) }));
        expect(withoutLineIds(again)).toEqual(withoutLineIds(first));
        expect(await prisma.payslipLine.count({ where: { payslip: { runId } } })).toBe(11);
      });

      it('names who is not in it with what to put right, and deletes their payslip', async () => {
        const own = await payCompany();
        const { asha } = await five(own);
        const runId = await openRun(own);
        await calculate(own, runId);
        await prisma.employee.update({ where: { id: asha }, data: { status: 'EXITED', exitDate: parseDay('2026-11-01') } });
        const farida = await hire(own, 'Farida');
        const gopal = await paid(own, 'Gopal', 95, { payType: 'HOURLY' });
        const problems = [
          { employeeId: asha, name: 'Asha', reason: 'INPUT_DOES_NOT_FIT', text: '2 unpaid days are typed. Type 0 to 1 day, whole or half. Asha works here on 1 day of November 2026.', link: `/hr/payroll/runs/2026-11?part=Inputs&open=${asha}` },
          { employeeId: farida, name: 'Farida', reason: 'NO_PAY_LINES', text: 'No pay is set for November 2026.', link: `/hr/employees/${farida}?tab=salary` },
          { employeeId: gopal, name: 'Gopal', reason: 'HOURS_MISSING', text: 'Paid per hour, and no hours are typed. Type 0 when there were none.', link: `/hr/payroll/runs/2026-11?part=Inputs&open=${gopal}` },
        ];
        expect(await read(own, runId)).toMatchObject({ outOfDate: true, notCalculated: problems });
        const result = await calculate(own, runId);
        expect(result).toMatchObject({ created: 4, removed: [{ employeeId: asha, name: 'Asha', manualLines: 0 }], notCalculated: problems });
        expect((await read(own, runId)).payslips.map(({ employee }) => employee.name).sort()).toEqual(['Bala', 'Chitra', 'Devi', 'Esha']);
      });

      it('is out of date after every change that gives another payslip, and not when the change is taken back', async () => {
        const own = await payCompany();
        const { asha, bala, chitra, esha, bonus, travel, days } = await five(own);
        const runId = await openRun(own);
        await calculate(own, runId);
        const change = (id: string, dto: object) => as(own, () => payroll.updateComponent(own.owner, id, dto));
        /** Out of date after a change; then it is calculated again. */
        const after = async (what: string, work: () => Promise<unknown>) => {
          await work();
          expect([what, await isOut(own, runId)]).toEqual([what, true]);
          await calculate(own, runId);
          expect([what, await isOut(own, runId)]).toEqual([what, false]);
        };

        const raise = await setPay(own, asha, own.basic, 23_000, '2026-11-20');
        expect(await isOut(own, runId)).toBe(true);
        await as(own, () => payroll.removeStructureLine(own.owner, raise.id, '2026-11-19', 'Typed wrong'));
        expect(await isOut(own, runId)).toBe(false);
        // The same number typed again asks for nothing.
        const same = await type(own, asha, 'UNPAID_DAYS', '2', { replaces: days, reason: 'Still two' });
        expect(await isOut(own, runId)).toBe(false);

        await after('a raise', () => setPay(own, asha, own.basic, 23_000, '2026-11-20'));
        await after('a renamed part', () => change(travel, { name: 'Bus fare' }));
        await after('a part that stays whole', () => change(travel, { reducedForUnpaid: false }));
        await after('an input', () => type(own, asha, 'UNPAID_DAYS', '3', { replaces: same.id }));
        await after('a bonus typed again', async () => {
          const { id } = await prisma.hrPayInput.findFirstOrThrow({ where: { employeeId: esha, kind: 'EARNING', takenOutAt: null } });
          await takeOut(own, id);
          await type(own, esha, 'EARNING', '5000', { componentId: bonus, reason: 'Deepavali' });
        });
        await after('another joining day', () => prisma.employee.update({ where: { id: bala }, data: { joiningDate: parseDay('2026-11-19') } }));
        await after('somebody new', () => paid(own, 'Hari', 10_000));
        await after('somebody who is not paid here any more', () => prisma.hrPersonStatutory.create({
          data: { companyId: own.companyId, employeeId: chitra, notPaidFrom: parseDay('2026-11-01'), notPaidReason: 'Partner', version: 1, changedById: own.owner.id, changedAt: new Date() },
        }));
        expect((await read(own, runId)).payslips.find(({ employeeId }) => employeeId === esha)!.lines).toContainEqual(expect.objectContaining({ name: 'Bus fare', amount: '2000.00' }));
      });

      it('two calculations at once write each line once, and an input in the same moment is in or makes it out of date', async () => {
        const own = await payCompany();
        const { chitra } = await five(own);
        const runId = await openRun(own);
        await Promise.all([calculate(own, runId), calculate(own, runId, own.hr)]);
        expect(await prisma.payslipLine.count({ where: { payslip: { runId } } })).toBe(11);
        await Promise.all([calculate(own, runId), type(own, chitra, 'ARREARS_BY_HAND', '750')]);
        const { payslips, outOfDate } = await read(own, runId);
        const isIn = payslips.find(({ employeeId }) => employeeId === chitra)!.lines.some(({ kind }) => kind === 'ARREARS_BY_HAND');
        expect(isIn).toBe(!outOfDate);
      });

      for (const [which, firstMonth, method] of [['of the new payroll', NOVEMBER, 'FULL'], ['of the payroll of before', null, 'SIMPLE']] as const) {
        it(`two who calculate a run ${which} for the first time at once both get it, and each line is there once`, async () => {
          const own = await payCompany(firstMonth);
          for (const name of ['Asha', 'Bala', 'Chitra']) await freeFromTax(prisma, own.companyId, await paid(own, name, 18_000));
          const outcomes: string[] = [];
          // Each time with a run that has no payslip yet.
          for (const month of ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03']) {
            const runId = await openRun(own, month);
            meetAtPayslips();
            const both = await Promise.all([own.owner, own.hr].map((user) => calculate(own, runId, user).then(({ created }) => `${created}`, ({ code, message }) => code ?? message)));
            beforePayslips = null;
            outcomes.push(...both, `${await prisma.payslip.count({ where: { runId } })} ${await prisma.payslipLine.count({ where: { payslip: { runId } } })}`);
            expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ method, netTotal: new Prisma.Decimal(54_000) });
          }
          expect(outcomes).toEqual(Array.from({ length: 5 }, () => ['3', '3', '3 3']).flat());
        });
      }

      it('has everybody who belongs to the month by one day, and names who is at work after the last one', async () => {
        const own = await payCompany();
        const [ends, starts] = [await paid(own, 'Ends on the 1st', 18_000), await hire(own, 'Starts on the 30th')];
        const { id: lineId } = await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId: ends } });
        await as(own, () => payroll.removeStructureLine(own.owner, lineId, '2026-11-01', 'Until then'));
        await setPay(own, starts, own.basic, 18_000, '2026-11-30');
        await paid(own, 'Joins on the 30th', 18_000, { joiningDate: parseDay('2026-11-30') });
        await freeFromTax(prisma, own.companyId, await paid(own, 'Leaves on the 1st', 18_000, { status: 'EXITED', isActive: false, exitDate: parseDay('2026-11-01') }));
        await paid(own, 'Still here', 18_000, { exitDate: parseDay('2026-10-31') });
        const runId = await openRun(own);
        const { notCalculated } = await calculate(own, runId);
        expect(notCalculated.map(({ name, reason }) => [name, reason])).toEqual([['Still here', 'LAST_DAY_IN_PAST']]);
        const { payslips } = await read(own, runId);
        expect(Object.fromEntries(payslips.map(({ employee, net }) => [employee.name, net]))).toEqual({ 'Ends on the 1st': '600.00', 'Starts on the 30th': '600.00', 'Joins on the 30th': '600.00', 'Leaves on the 1st': '600.00' });
      });

      it('writes the month of the run on each payslip', async () => {
        const own = await payCompany();
        await freeFromTax(prisma, own.companyId, await paid(own, 'Asha', 18_000));
        for (const [month, forYear, forMonth] of [[NOVEMBER, 2026, 11], [JANUARY, 2027, 1]] as const) {
          const runId = await openRun(own, month);
          await calculate(own, runId);
          expect(await prisma.payslip.findMany({ where: { runId }, select: { forYear: true, forMonth: true } })).toEqual([{ forYear, forMonth }]);
        }
      });

      it('has the lines in the same order after every calculation, also two of one part', async () => {
        const own = await payCompany();
        const devi = await paid(own, 'Devi', 90, { payType: 'HOURLY' });
        const rent = await partOf(own, 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' });
        const line = { companyId: own.companyId, employeeId: devi, componentId: rent, typedOn: parseDay('2026-01-01') };
        await prisma.employeeSalaryStructureLine.createMany({ data: [
          { ...line, amount: 3_000, payType: 'MONTHLY', effectiveFrom: parseDay('2026-01-01'), effectiveTo: parseDay('2026-11-15'), supersededAt: new Date(), endReason: 'REPLACED' },
          { ...line, amount: 10, payType: 'HOURLY', effectiveFrom: parseDay('2026-11-16') },
        ] });
        await type(own, devi, 'HOURS', '100');
        const runId = await openRun(own);
        const orders: string[] = [];
        for (let times = 0; times < 10; times += 1) {
          await calculate(own, runId);
          orders.push((await read(own, runId)).payslips[0].lines.map(({ name, amount }) => `${name} ${amount}`).join(', '));
        }
        expect(orders).toEqual(Array(10).fill('Basic pay 9000.00, House rent 500.00, House rent 1500.00'));
      });

      it('is made for a month from the first one to 12 months ahead, by a signed-in person', async () => {
        const own = await payCompany(JANUARY);
        expect(await sentence(openRun(own, '2028-01'))).toBe('Choose a month from January 2027 to December 2027.');
        for (const mark of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) expect(await refusal(openRun(own, JANUARY, { ...own.owner, ...mark }))).toBe('403');
        const runId = await openRun(own, '2027-12');
        for (const mark of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) {
          expect(await refusal(calculate(own, runId, { ...own.owner, ...mark }))).toBe('403');
          expect(await read(own, runId, { ...own.owner, ...mark })).toMatchObject({ actions: [] });
        }
        // The payroll of before goes on as it was, also for months that lie further back.
        await openRun(own, '2026-12', { ...own.owner, apiKeyId: 'k' });
      });

      it('waits while nobody has chosen where the days come from, and while the new payroll is switched off', async () => {
        const own = await payCompany();
        const asha = await paid(own, 'Asha', 18_000);
        const runId = await openRun(own);
        await calculate(own, runId);
        const ofCompany = { where: { companyId: own.companyId, key: 'DAYS_FROM' } };
        const rule = await prisma.hrCompanyRule.findFirstOrThrow(ofCompany);
        await prisma.hrCompanyRule.deleteMany(ofCompany);
        expect(await sentence(calculate(own, runId))).toBe('Nobody has chosen yet where the days of a month come from. Choose it on Pay setup first.');
        expect(await read(own, runId)).toMatchObject({ outOfDate: true, actions: [], payslips: [{ net: '18000.00' }] });
        expect(await read(own, await openRun(own, '2026-12'))).toMatchObject({ outOfDate: false, actions: [], payslips: [] });
        await prisma.hrCompanyRule.create({ data: { ...rule, value: 'TYPED' } });
        expect(await read(own, runId)).toMatchObject({ outOfDate: false, actions: ['generate'] });

        await flags.setEnabled(own.companyId, 'hr-payroll', false);
        expect(await refusal(calculate(own, runId))).toBe('409 PAYROLL_PAUSED');
        expect(await read(own, runId)).toMatchObject({ method: 'FULL', actions: [], outOfDate: false, payslips: [{ employeeId: asha, net: '18000.00' }] });
        expect(await refusal(as(own, () => payroll.createComponent(own.owner, { code: 'NEW', name: 'New', reducedForUnpaid: true })))).toBe('403 PAYROLL_OFF');
      });

      it('past the draft it shows what is stored and says what has changed since, and nothing is typed for its month', async () => {
        const own = await payCompany();
        const { asha, days } = await five(own);
        const runId = await openRun(own);
        await calculate(own, runId);
        await setRunStatus(prisma, runId, 'REVIEW');
        const text = 'The run for November 2026 is no longer a draft, so nothing can be typed for it or taken out.';
        expect(await sentence(type(own, asha, 'UNPAID_DAYS', '3', { replaces: days }))).toBe(text);
        expect(await sentence(takeOut(own, days))).toBe(text);
        await setPay(own, asha, own.basic, 30_000, '2026-11-01');
        expect(await read(own, runId)).toMatchObject({ status: 'REVIEW', actions: ['approve', 'return'], outOfDate: true, notCalculated: [], netTotal: '92596.67' });
        expect(await refusal(calculate(own, runId))).toBe('409 RUN_STATUS_CHANGED');
        // Another month is open.
        await type(own, asha, 'UNPAID_DAYS', '1', { month: '2026-12' });
      });

      it('200 people with three parts and two inputs each take as many queries as 3', async () => {
        const own = await payCompany();
        const parts = [own.basic, await partOf(own, 'House rent', { kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' }), await partOf(own, 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' })];
        const bonus = await partOf(own, 'Bonus', { kind: 'BONUS', wageGroup: 'ALLOWANCE' });
        const { companyId } = own;
        const crowd = async (count: number) => {
          const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, employeeCode: `C-${++seq}`, name: `Worker ${seq}` }));
          await prisma.employee.createMany({ data: staff });
          const day = parseDay('2026-01-01');
          await prisma.employeeSalaryStructureLine.createMany({ data: staff.flatMap(({ id }) => parts.map((componentId) => ({ companyId, employeeId: id, componentId, amount: 6_000, payType: 'MONTHLY' as const, typedOn: day, effectiveFrom: day }))) });
          const typed = { companyId, month: monthStart(NOVEMBER), reason: 'As told', enteredById: own.owner.id, enteredAt: new Date() };
          await prisma.hrPayInput.createMany({ data: staff.flatMap(({ id: employeeId }) => [
            { ...typed, employeeId, key: randomUUID(), kind: 'UNPAID_DAYS' as const, number: 1 }, { ...typed, employeeId, key: randomUUID(), kind: 'EARNING' as const, componentId: bonus, amount: 500 },
          ]) });
        };
        const runId = await openRun(own);
        /** The queries of a calculation, of reading the run and of reading the inputs, and how long the first two took. */
        const measure = async (count: number) => {
          const [counts, seconds]: number[][] = [[], []];
          for (const work of [() => calculate(own, runId), () => read(own, runId), () => typedIn(own)]) {
            const start = performance.now();
            queries = 0;
            await work();
            counts.push(queries);
            seconds.push((performance.now() - start) / 1000);
          }
          expect((await read(own, runId)).netTotal).toBe(`${count * 17_900}.00`);
          return { counts, seconds };
        };
        await crowd(3);
        await measure(3);
        const few = await measure(3);
        await crowd(197);
        await measure(200);
        const many = await measure(200);
        expect(many.counts).toEqual(few.counts);
        expect(many.seconds[0]).toBeLessThan(5);
        expect(many.seconds[1]).toBeLessThan(2);
      });
    });

    describe('what is typed', () => {
      it('stands by name with who typed it, what else can be, and for a group that changes the days without extras', async () => {
        const own = await payCompany();
        const { asha, bala, devi, esha } = await five(own);
        const job = { companyId: own.companyId, employeeId: bala, employmentType: 'FULL_TIME', applied: true } as const;
        await prisma.hrJobLine.createMany({ data: [{ ...job, legalGroup: 'WORKER' }, { ...job, validFrom: parseDay('2026-11-28'), legalGroup: 'MANAGER' }] });
        await prisma.hrJobLine.create({ data: { ...job, employeeId: asha, legalGroup: 'MANAGER' } });
        const { month, people } = await typedIn(own, own.hr);
        expect([month, people.map(({ employee }) => employee.name)]).toEqual([NOVEMBER, ['Asha', 'Bala', 'Chitra', 'Devi', 'Esha']]);
        const of = (id: string) => people.find(({ employee }) => employee.id === id)!;
        const FOR_ALL = ['HOURS', 'EXTRA_HOURS', 'HOLIDAYS_WORKED'];
        expect(of(asha)).toMatchObject({ employedDays: 30, mayType: true, takes: ['UNPAID_DAYS'], withoutExtras: [], inputs: [{ kind: 'UNPAID_DAYS', number: '2', amount: null, component: null, reason: 'As told', by: 'Suganya', at: expect.any(String) }] });
        expect(of(bala)).toMatchObject({ employedDays: 13, takes: ['UNPAID_DAYS', ...FOR_ALL], withoutExtras: [{ from: '2026-11-28', to: '2026-11-30' }], inputs: [] });
        expect(of(devi)).toMatchObject({ takes: [...FOR_ALL, 'FREE_DAYS'], withoutExtras: [] });
        expect(of(esha).inputs.map(({ kind, amount, number, component }) => [kind, component?.name ?? null, amount ?? number])).toEqual([['UNPAID_DAYS', null, '2'], ['DEDUCTION', 'Damage', '1000.00'], ['EARNING', 'Festival bonus', '5000.00']]);
      });

      it('a number replaces the one that was shown, and the old row stays with who took it out and when', async () => {
        const own = await payCompany();
        const asha = await paid(own, 'Asha', 18_000);
        const first = await type(own, asha, 'UNPAID_DAYS', '2');
        const second = await type(own, asha, 'UNPAID_DAYS', '1.5', { replaces: first.id, user: own.hr, reason: 'One was half' });
        expect(second).toMatchObject({ number: '1.5', by: 'Meena', reason: 'One was half' });
        expect(await prisma.hrPayInput.findUniqueOrThrow({ where: { id: first.id } })).toMatchObject({ number: new Prisma.Decimal(2), takenOutById: own.hr.id, takenOutAt: expect.any(Date) });
        // Shown before the change: by its id, or by nothing.
        for (const replaces of [first.id, null]) {
          await expect(type(own, asha, 'UNPAID_DAYS', '3', { replaces })).rejects.toMatchObject({ status: 409, response: { code: 'CHANGED_MEANWHILE', details: { by: 'Meena', at: second.at } } });
        }
        // Somebody has just replaced it, so taking it out would do something else than it says.
        expect(await refusal(takeOut(own, first.id))).toBe('409 CHANGED_MEANWHILE');
        await takeOut(own, second.id);
        expect(await takeOut(own, second.id)).toEqual({ ok: true });
        expect(await refusal(type(own, asha, 'UNPAID_DAYS', '3', { replaces: second.id }))).toBe('409 CHANGED_MEANWHILE');
        const bala = await paid(own, 'Bala', 18_000);
        expect(await refusal(type(own, bala, 'UNPAID_DAYS', '3', { replaces: second.id }))).toBe('400 replaces');
        expect(await refusal(takeOut(own, randomUUID()))).toBe('404');
        expect(await story(own)).toEqual([
          'PAY_INPUT_ADDED: month - > 2026-11, unpaidDays - > 2 (As told)',
          'PAY_INPUT_ADDED: month - > 2026-11, unpaidDays 2 > 1.5 (One was half)',
          'PAY_INPUT_TAKEN_OUT: month 2026-11 > -, unpaidDays 1.5 > -',
        ]);
      });

      it('the same request again adds nothing, also after the state has changed, and with other content it is refused', async () => {
        const own = await payCompany();
        const { asha, bonus } = await five(own);
        const sent = { key: randomUUID(), componentId: bonus, reason: 'Pongal' };
        const [one, two] = await Promise.all([type(own, asha, 'EARNING', '500', sent), type(own, asha, 'EARNING', '500.00', sent)]);
        expect(two).toEqual(one);
        const runId = await openRun(own);
        await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'REVIEW' } });
        expect(await type(own, asha, 'EARNING', '500', sent)).toEqual(one);
        for (const [value, more] of [['501', {}], ['500', { reason: 'Other' }], ['500', { month: '2026-12' }]] as const) expect(await refusal(type(own, asha, 'EARNING', value, { ...sent, ...more }))).toBe('409 KEY_USED');
        expect(await prisma.hrPayInput.count({ where: { employeeId: asha, kind: 'EARNING' } })).toBe(1);
        expect((await story(own)).filter((line) => line.includes('Pongal') && line.includes('500.00'))).toHaveLength(1);
      });

      it('two people who replace the same number: one is saved, the other hears who was first', async () => {
        const own = await payCompany();
        const { asha, days } = await five(own);
        const results = await Promise.all([refusal(type(own, asha, 'UNPAID_DAYS', '3', { replaces: days })), refusal(type(own, asha, 'UNPAID_DAYS', '4', { replaces: days, user: own.hr }))]);
        expect(results.sort()).toEqual(['409 CHANGED_MEANWHILE', 'done']);
        // The first number of a kind, too.
        const firsts = await Promise.all([refusal(type(own, asha, 'HOURS', '200')), refusal(type(own, asha, 'HOURS', '208', { user: own.hr }))]);
        expect(firsts.sort()).toEqual(['409 CHANGED_MEANWHILE', 'done']);
        expect(await prisma.hrPayInput.count({ where: { employeeId: asha, kind: 'HOURS' } })).toBe(1);
      });

      it('fits the person, the month and the part, or is refused with what is wrong', async () => {
        const own = await payCompany();
        const { asha, bala, devi, bonus, damage } = await five(own);
        const wrong = async (...sent: Parameters<typeof type> extends [Own, ...infer R] ? R : never) => sentence(type(own, ...sent));
        expect(await wrong(bala, 'UNPAID_DAYS', '14')).toBe('Type 0 to 13 days, whole or half. Bala works here on 13 days of November 2026.');
        expect(await wrong(devi, 'UNPAID_DAYS', '1')).toBe('This does not count for Devi, who is paid per hour.');
        expect(await refusal(type(own, bala, 'FREE_DAYS', '1'))).toBe('400 kind');
        expect(await wrong(asha, 'EARNING', '5', { componentId: damage })).toBe('Choose an earning from the list.');
        expect(await wrong(asha, 'DEDUCTION', '5', { componentId: bonus })).toBe('Choose a deduction from the list.');
        expect(await refusal(type(own, asha, 'EARNING', '5', { componentId: randomUUID() }))).toBe('400 componentId');
        const [off, open] = [await partOf(own, 'Old gift', { kind: 'BONUS', wageGroup: 'ALLOWANCE', isActive: false }), await partOf(own, 'Special pay', {})];
        expect(await wrong(asha, 'EARNING', '5', { componentId: off })).toBe('"Old gift" is switched off; switch it on first');
        expect(await refusal(type(own, asha, 'EARNING', '5', { componentId: open }))).toBe('409 PART_NOT_SET');
        expect(await wrong(asha, 'DEDUCTION', '5', { componentId: own.pf })).toBe('"PF" ends on 31 October 2026: from November 2026 on the new payroll takes PF, ESI, taxes and advances by itself.');
        for (const month of ['2026-10', '2028-01']) expect(await wrong(asha, 'UNPAID_DAYS', '1', { month })).toBe('Choose a month from November 2026 to December 2027.');
        expect(await refusal(type(own, randomUUID(), 'UNPAID_DAYS', '1'))).toBe('404');

        const kiran = await paid(own, 'Kiran', 18_000, { status: 'EXITED', exitDate: parseDay('2026-10-31') });
        expect(await wrong(kiran, 'UNPAID_DAYS', '1')).toBe('Kiran does not work here in November 2026.');
        await prisma.hrPersonStatutory.create({ data: { companyId: own.companyId, employeeId: asha, notPaidFrom: parseDay('2026-11-01'), notPaidReason: 'Partner', version: 1, changedById: own.owner.id, changedAt: new Date() } });
        expect(await wrong(asha, 'UNPAID_DAYS', '1')).toBe('Asha is not paid through payroll in November 2026.');
        // Whoever has something typed stays on the page until it is taken out.
        expect((await typedIn(own)).people.find(({ employee }) => employee.id === asha)).toMatchObject({ employedDays: 0, takes: [], inputs: [{ kind: 'UNPAID_DAYS' }] });

        const other = await payCompany(null);
        expect(await refusal(type(other, await paid(other, 'Lata', 18_000), 'UNPAID_DAYS', '1'))).toBe('409 NOT_STARTED');
        expect(await refusal(typedIn(other))).toBe('409 NOT_STARTED');
      });

      for (const [why, facts] of [['is not paid through payroll', { notPaidFrom: parseDay('2026-11-01'), notPaidReason: 'Partner' }], ['does not work here', null]] as const) {
        it(`why somebody is not in the month is told to the Owner and HR alone: ${why}`, async () => {
          const own = await payCompany();
          const asha = await paid(own, 'Asha', 18_000, facts ? {} : { status: 'EXITED', exitDate: parseDay('2026-10-31') });
          if (facts) await prisma.hrPersonStatutory.create({ data: { companyId: own.companyId, employeeId: asha, ...facts, version: 1, changedById: own.owner.id, changedAt: new Date() } });
          const other = { ...own.accountant, permissions: own.owner.permissions };
          const told = (user: RequestUser) => sentence(type(own, asha, 'UNPAID_DAYS', '1', { user }));
          expect([await told(own.owner), await told(own.hr), await told(other)]).toEqual([`Asha ${why} in November 2026.`, `Asha ${why} in November 2026.`, 'Asha is not in the payroll in November 2026.']);
        });
      }

      it('leaves no number and no amount in the audit log', async () => {
        const own = await payCompany();
        const { days } = await five(own);
        await takeOut(own, days);
        const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_INPUT' }, orderBy: { createdAt: 'asc' }, select: { action: true, newValues: true, oldValues: true } });
        expect(logged).toHaveLength(10);
        expect(logged[0]).toEqual({ action: 'CREATE', oldValues: null, newValues: { event: 'PAY_INPUT_ADDED', kind: 'UNPAID_DAYS', month: NOVEMBER } });
        expect(logged.at(-1)).toMatchObject({ action: 'DELETE', newValues: { event: 'PAY_INPUT_TAKEN_OUT' } });
        expect(JSON.stringify(logged)).not.toMatch(/5000|1000|176|Pongal|Asha/);
      });
    });

    describe('who sees and changes what', () => {
      const HIDDEN = { hidden: true } as const;
      const hide = (of: Own, employeeId: string, hidden = true) => as(of, () => hiddenPay.set(of.owner, employeeId, { ...HIDDEN, hidden }));

      it('nobody but the Owner types for themselves, and a part of their own pay stays as it is', async () => {
        const own = await payCompany();
        const { asha, travel, esha, days } = await five(own);
        await prisma.employee.update({ where: { id: asha }, data: { userId: own.hr.id } });
        expect(await refusal(type(own, asha, 'UNPAID_DAYS', '3', { replaces: days, user: own.hr }))).toBe('403 OWN_RECORD');
        expect(await refusal(takeOut(own, days, own.hr))).toBe('403 OWN_RECORD');
        expect((await typedIn(own, own.hr)).people.map(({ mayType }) => mayType)).toEqual([false, true, true, true, true]);
        expect((await typedIn(own, own.accountant)).people.map(({ mayType }) => mayType)).toEqual([false, false, false, false, false]);
        const whole = (id: string, user: RequestUser, reducedForUnpaid = false) => refusal(as(own, () => payroll.updateComponent(user, id, { reducedForUnpaid })));
        expect(await whole(own.basic, own.hr)).toBe('403 OWN_RECORD');
        expect(await whole(travel, own.hr)).toBe('done');
        await hide(own, esha);
        expect(await whole(travel, own.hr, true)).toBe('403 PAY_HIDDEN');
        expect(await whole(travel, own.owner, true)).toBe('done');
        expect(await whole(own.pf, own.owner)).toBe('400 reducedForUnpaid');
      });

      for (const [when, firstMonth, over, counts] of [['after a start', NOVEMBER, '2026-10-31', '2026-11-01'], ['before one', null, '2026-09-30', '2026-10-01']] as const) {
        it(`how a part counts on unpaid days is open to HR once their own pay and hidden pay have ended with it: ${when}`, async () => {
          const own = await payCompany(firstMonth);
          const [travel, phone] = [await partOf(own, 'Travel', { kind: 'TRAVEL', wageGroup: 'ALLOWANCE' }), await partOf(own, 'Phone', { kind: 'OTHER', wageGroup: 'FULL' })];
          const [self, hidden] = [await hire(own, 'Meena', { userId: own.hr.id }), await hire(own, 'Hari')];
          const change = (id: string) => refusal(as(own, () => payroll.updateComponent(own.hr, id, { reducedForUnpaid: false })));
          const answers: string[] = [];
          for (const [part, employeeId] of [[travel, self], [phone, hidden]]) {
            const { id } = await setPay(own, employeeId, part, 500);
            await as(own, () => payroll.removeStructureLine(own.owner, id, counts, 'Until then'));
            if (employeeId === hidden) await prisma.employee.update({ where: { id: hidden }, data: { payHiddenAt: new Date() } });
            answers.push(await change(part));
            await as(own, () => payroll.removeStructureLine(own.owner, id, over, 'Until then'));
            answers.push(await change(part));
          }
          expect(answers).toEqual(['403 OWN_RECORD', 'done', '403 PAY_HIDDEN', 'done']);
        });
      }

      it('hidden people are in no answer for anybody else: no name, no amount and no number of them', async () => {
        const own = await payCompany();
        const { devi, asha } = await five(own);
        const runId = await openRun(own);
        await calculate(own, runId);
        expect(await hide(own, devi)).toMatchObject({ removedFromDrafts: [{ runId, period: NOVEMBER, manualLines: 0 }] });
        for (const user of [own.hr, own.accountant]) {
          const answers = [await read(own, runId, user), await typedIn(own, user)];
          expect(JSON.stringify(answers)).not.toMatch(/Devi|20880|92596|93596/);
          expect(answers[0]).toMatchObject({ ownerOnlyCount: 0, employeeCount: 4, outOfDate: false, netTotal: '71716.67' });
        }
        expect(await calculate(own, runId, own.hr)).toMatchObject({ created: 4, removed: [], ownerOnlyCount: 0, netTotal: '71716.67' });
        expect(await calculate(own, runId)).toMatchObject({ created: 4, ownerOnlyCount: 1 });
        expect(await read(own, runId)).toMatchObject({ ownerOnlyCount: 1, employeeCount: 4 });
        expect((await typedIn(own)).people.map(({ employee }) => employee.name)).not.toContain('Devi');
        expect(await refusal(type(own, devi, 'ARREARS_BY_HAND', '5', { user: own.hr }))).toBe('403 PAY_HIDDEN');
        // The Owner types it for the own run.
        const { id: arrears } = await type(own, devi, 'ARREARS_BY_HAND', '5');
        const { id } = await prisma.hrPayInput.findFirstOrThrow({ where: { employeeId: devi } });
        expect(await refusal(takeOut(own, id, own.hr))).toBe('403 PAY_HIDDEN');
        expect(await refusal(takeOut(own, arrears))).toBe('done');
        expect((await story(own, own.hr)).length).toBe((await story(own)).length - 6);

        // Shown again, what was typed counts again.
        await hide(own, devi, false);
        expect(await calculate(own, runId, own.hr)).toMatchObject({ created: 5, netTotal: '92596.67' });

        // Hidden after a run was paid: its totals would give the pay away.
        await setRunStatus(prisma, runId, 'PAID');
        await hide(own, asha);
        for (const user of [own.hr, own.accountant]) {
          const run = await read(own, runId, user);
          expect(run).toMatchObject({ grossTotal: null, deductionsTotal: null, netTotal: null, employer: null, employeeCount: 4, ownerOnlyCount: 0 });
          expect(JSON.stringify(run)).not.toMatch(/Asha|20533|92596|93596|72063/);
        }
        expect(await read(own, runId)).toMatchObject({ netTotal: '92596.67', employeeCount: 5 });
      });

      it('others than the Owner and HR are not told that somebody is not paid through payroll', async () => {
        const own = await payCompany();
        const { asha, bala } = await five(own);
        const runId = await openRun(own);
        await calculate(own, runId);
        await type(own, bala, 'UNPAID_DAYS', '1');
        await prisma.employee.update({ where: { id: bala }, data: { status: 'EXITED', joiningDate: parseDay('2026-01-01'), exitDate: parseDay('2026-10-31') } });
        await prisma.hrPersonStatutory.create({
          data: { companyId: own.companyId, employeeId: asha, disabilityFrom: parseDay('2026-01-01'), notPaidFrom: parseDay('2026-11-01'), notPaidReason: 'Partner', version: 1, changedById: own.owner.id, changedAt: new Date() },
        });
        const texts = async (user: RequestUser) => (await read(own, runId, user)).notCalculated.map(({ text }) => text);
        const typed = (name: string, why: string) => `Something is typed for November 2026, but ${name} ${why} then. Take it out.`;
        for (const user of [own.owner, own.hr]) expect(await texts(user)).toEqual([typed('Asha', 'is not paid through payroll'), typed('Bala', 'does not work here')]);
        expect(await texts(own.accountant)).toEqual([typed('Asha', 'is not in the payroll'), typed('Bala', 'is not in the payroll')]);
        const answers = JSON.stringify([await read(own, runId, own.accountant), await typedIn(own, own.accountant)]);
        // The amount that the company pays for ESI has its own field, for whoever reads payslips.
        expect(answers.replaceAll('"esi":"0.00"', '')).not.toMatch(/ESI|Partner|disab|notPaid|not paid|2026-01-01/i);
      });

      it('another company reads and changes nothing', async () => {
        const [own, other] = [await payCompany(), await payCompany()];
        const { asha, days } = await five(own);
        const runId = await openRun(own);
        expect((await typedIn(other)).people).toEqual([]);
        for (const work of [() => type(other, asha, 'UNPAID_DAYS', '1'), () => takeOut(other, days), () => calculate(other, runId), () => read(other, runId)]) expect(await refusal(work())).toMatch(/^404/);
      });
    });

    it('the start taken back takes the draft and everything typed along, and the payroll of before pays as before', async () => {
      const own = await payCompany(null);
      const asha = await paid(own, 'Asha', 18_000);
      await freeFromTax(prisma, own.companyId, asha);
      await setPay(own, asha, own.pf, 1_800);
      const version = async () => (await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } })).version;
      const start = async () => {
        await prisma.hrPfCover.deleteMany({ where: { companyId: own.companyId } });
        await prisma.hrEsiCover.deleteMany({ where: { companyId: own.companyId } });
        await decideCovers(prisma, { companyId: own.companyId, userId: own.owner.id }, JANUARY);
        const now = await version();
        await as(own, () => setup.start(own.owner, { firstMonth: JANUARY, endOldDeductions: true, deleteDrafts: true, version: now }));
      };
      await start();
      const bonus = await partOf(own, 'Bonus', { kind: 'BONUS', wageGroup: 'ALLOWANCE' });
      const days = await type(own, asha, 'UNPAID_DAYS', '2', { month: JANUARY });
      await type(own, asha, 'EARNING', '500', { month: JANUARY, componentId: bonus });
      await type(own, asha, 'UNPAID_DAYS', '1', { month: '2027-02' });
      const runId = await openRun(own, JANUARY);
      expect(await calculate(own, runId)).toMatchObject({ netTotal: '17338.71' });
      const now = await version();
      await as(own, () => setup.takeBackStart(own.owner, true, now));

      const ofCompany = { where: { companyId: own.companyId } };
      expect([await prisma.payrollRun.count(ofCompany), await prisma.payslip.count(ofCompany), await prisma.hrPayInput.count({ where: { ...ofCompany.where, takenOutAt: null } })]).toEqual([0, 0, 0]);
      expect(await prisma.hrPayInput.findUniqueOrThrow({ where: { id: days.id } })).toMatchObject({ takenOutById: own.owner.id });
      const { code } = await prisma.salaryComponent.findUniqueOrThrow({ where: { id: bonus } });
      const why = '(The start of the new payroll was taken back)';
      expect((await story(own)).slice(-2).sort()).toEqual([
        `PAY_INPUT_TAKEN_OUT: month 2027-01 > -, unpaidDays 2 > -, component ${code} > -, amount 500.00 > - ${why}`, `PAY_INPUT_TAKEN_OUT: month 2027-02 > -, unpaidDays 1 > - ${why}`,
      ]);
      const before = await openRun(own, JANUARY);
      expect(await calculate(own, before)).toMatchObject({ netTotal: '16200.00' });
      await start();
      expect((await typedIn(own, own.owner, JANUARY)).people).toMatchObject([{ inputs: [] }]);
    });
  });
});

import { randomUUID } from 'crypto';
import { type HttpException, Logger } from '@nestjs/common';
import { PrismaPg } from '@prisma/adapter-pg';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import * as hrHistory from '../src/modules/employees/hr-history';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import type { CreateSalaryComponentDto } from '../src/modules/payroll/dto/create-salary-component.dto';
import type { CreateStructureLineDto } from '../src/modules/payroll/dto/create-structure-line.dto';
import type { UpdateSalaryComponentDto } from '../src/modules/payroll/dto/update-salary-component.dto';
import { formatDay, NOT_CORRECTED, parseDay } from '../src/modules/payroll/pay-lines';
import { monthsLater } from '../src/modules/payroll/pay-months';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { CoversService } from '../src/modules/payroll/statutory/covers.service';
import type { AcceptCoversDto, CoversDto, CoversQuery, SetEsiDto, SetFactsDto, SetPfDto } from '../src/modules/payroll/statutory/employee-pay.dto';
import { EmployeePayService } from '../src/modules/payroll/statutory/employee-pay.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { decideCovers, enterTotals, freeFromTax, stored, payReady } from './helpers/pay-ready';

/** Percentages in the pay, and who is in PF and ESI, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Salary of a person (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let setup: PaySetupService;
  let pay: EmployeePayService;
  let covers: CoversService;
  let history: HrHistoryService;
  /** Since a test has set it to 0. */
  let queries = 0;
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

  /** Every read runs in a transaction, which first says whose rows it may see. */
  function countQueries() {
    const { connect } = PrismaPg.prototype;
    jest.spyOn(PrismaPg.prototype, 'connect').mockImplementation(async function connectCounted(this: PrismaPg) {
      const database = await connect.call(this);
      const start = database.startTransaction.bind(database);
      database.startTransaction = async (level) => {
        const tx = await start(level);
        const read = tx.queryRaw.bind(tx);
        tx.queryRaw = (sql) => { queries += 1; return read(sql); };
        return tx;
      };
      return database;
    });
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
    pay = new EmployeePayService(prisma, audit, office, payroll);
    covers = new CoversService(prisma, audit, office);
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

    const payroll = new PayrollService(prisma, { logTenant: async () => undefined } as never, new HrOffice({ isEnabled: async () => false } as never), new PayrollBooks(payrollPortStub()));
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

  describe('with the new payroll', () => {
    type Pay = Company & { shopId: string; owner: RequestUser; hr: RequestUser; basic: string; pf: string };
    const JANUARY = '2027-01-01';
    const CEILING = { employeeOn: 'CEILING', employerOn: 'CEILING' } as const;
    /** Noon in India on a day. Only the clock: the database driver needs its timers. */
    const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });

    beforeEach(() => { at('2026-12-28'); });
    afterEach(() => { jest.useRealTimers(); });

    /** Everything is entered for a start, and Asha works at its shop. Nobody has pay yet. */
    async function payCompany(): Promise<Pay> {
      const { companyId, employeeId } = await company();
      const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
      const shop = await prisma.shop.create({ data: { companyId, shopNumber: `SA-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `sa-${tag.toLowerCase()}-${seq}@e2e.local` } });
      const parts = await payReady(prisma, flags, { companyId, shopId: shop.id, userId: owner.id });
      await freeFromTax(prisma, companyId, employeeId);
      return { companyId, employeeId, shopId: shop.id, owner, hr, basic: parts.basic.id, pf: parts.pf.id };
    }
    async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const { id, email } = await prisma.user.create({ data: { name, email: `sa-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
      await prisma.companyMembership.create({ data: { userId: id, companyId, roleId } });
      return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], ...marks };
    }
    const hire = async ({ companyId, shopId }: Pay, name: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) => {
      const { id } = await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${++seq}`, name, ...more } });
      await freeFromTax(prisma, companyId, id);
      return id;
    };
    /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
    const as = <T>({ companyId }: Company, call: () => Promise<T>) => {
      jest.setSystemTime(Date.now() + 1);
      return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
    };
    /** Status with the code or the named field of a refusal, or 'done'. */
    const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
      if (!error.getStatus) throw error;
      const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
      return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
    });

    const addPart = (of: Pay, name: string, dto: Partial<CreateSalaryComponentDto> = {}) => as(of, () => payroll.createComponent(of.owner, { code: `P${++seq}`, name, ...dto }));
    const change = (of: Pay, id: string, dto: UpdateSalaryComponentDto) => as(of, () => payroll.updateComponent(of.owner, id, dto));
    const percentOf = (percentOfId: string) => ({ calc: 'PERCENT', percentOfId } as const);
    const setPay = (of: Pay, componentId: string, amount: number, effectiveFrom: string, { employeeId = of.employeeId, user = of.owner, ...more }: Partial<CreateStructureLineDto> & { employeeId?: string; user?: RequestUser } = {}) =>
      as(of, async () => stored(await payroll.addStructureLine(user, employeeId, { componentId, amount, effectiveFrom, reason: 'As agreed', ...more })));
    const PERCENT = { unit: 'PERCENT' } as const;
    /** A day before the first one takes the line out as a mistake. */
    const endPay = (of: Pay, lineId: string, lastDay: string) => as(of, () => payroll.removeStructureLine(of.owner, lineId, lastDay, 'Typed wrong'));
    /** What somebody gets of a part: "40% from 2027-01-01", "7200 from 2026-01-01 to 2026-12-31". */
    const payOf = async (of: Pay, componentId: string) =>
      (await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId: of.employeeId, componentId, ...NOT_CORRECTED }, orderBy: { effectiveFrom: 'asc' } }))
        .map(({ unit, amount, effectiveFrom, effectiveTo }) => `${amount}${unit === 'PERCENT' ? '%' : ''} from ${formatDay(effectiveFrom)}${effectiveTo ? ` to ${formatDay(effectiveTo)}` : ''}`);
    const versionOf = async (of: Pay) => (await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: of.companyId } })).version;
    const startNow = async (of: Pay, firstMonth: string) => {
      await enterTotals(prisma, { companyId: of.companyId, userId: of.owner.id }, firstMonth);
      const version = await versionOf(of);
      return as(of, () => setup.start(of.owner, { firstMonth, endOldDeductions: true, deleteDrafts: true, version }));
    };
    /** Once it is decided who is in PF and in ESI. */
    const start = async (of: Pay, firstMonth: string) => {
      await decideCovers(prisma, { companyId: of.companyId, userId: of.owner.id }, firstMonth);
      return startNow(of, firstMonth);
    };
    const takeBack = async (of: Pay) => {
      const version = await versionOf(of);
      return as(of, () => setup.takeBackStart(of.owner, true, version));
    };
    /** The total of a new run of the payroll of before. */
    const runOf = async (of: Pay, periodYear: number, periodMonth: number) => {
      const { id } = await as(of, () => payroll.createRun(of.owner, { periodYear, periodMonth }));
      return (await as(of, () => payroll.generate(of.owner, id))).netTotal;
    };
    /** A part of the history, oldest first: "PAY_PF_SET: month - > 2027-01, pfCover - > OUT (why)". */
    const story = async (of: Pay, user = of.owner, actions = /./) => (await as(of, () => history.list(user, { kind: 'pay', take: 100 }))).data.reverse().filter(({ action }) => actions.test(action))
      .map(({ action, changes, reason }) => `${action}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);

    const payPage = (of: Pay, user = of.owner, employeeId = of.employeeId, month?: string) => as(of, () => pay.of(user, employeeId, month));
    const list = (of: Pay, user = of.owner, query: CoversQuery = {}) => as(of, () => covers.list(user, query));
    const setPf = (of: Pay, sent: Partial<SetPfDto>, user = of.owner, employeeId = of.employeeId) => as(of, () => pay.setPf(user, employeeId, { month: '2027-01', cover: 'PF_AND_PENSION', ...CEILING, reason: null, version: 0, ...sent }));
    const setEsi = (of: Pay, sent: Partial<SetEsiDto>, user = of.owner, employeeId = of.employeeId) => as(of, () => pay.setEsi(user, employeeId, { month: '2027-01', cover: 'IN', reason: null, version: 0, ...sent }));
    const setFacts = (of: Pay, sent: Partial<SetFactsDto>, user = of.owner, employeeId = of.employeeId) => as(of, () => pay.setFacts(user, employeeId, { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, version: 0, ...sent }));
    /** The proposals of a list, as its button sends them. */
    const proposed = ({ people }: CoversDto) => people.map(({ employee, version, pf, esi }) => {
      const shown = <K>(open: { month: string; cover: K | null } | null | undefined) => (open?.cover ? { month: open.month, cover: open.cover } : null);
      const shownEsi = shown(esi?.open);
      return { employeeId: employee.id, version, pf: shown(pf?.open), esi: shownEsi && { ...shownEsi, until: esi?.open?.until ?? null } };
    });
    const accept = (of: Pay, people: AcceptCoversDto['people'], user = of.owner) => as(of, () => covers.accept(user, { people }));

    describe('percentages', () => {
      it('a part becomes a percentage of an earning that is an amount and in use, and each step is in the history', async () => {
        const [own, other] = [await payCompany(), await payCompany()];
        const add = (name: string, dto: Partial<CreateSalaryComponentDto>) => refusal(addPart(own, name, dto));
        expect(await add('Union fee', { type: 'DEDUCTION', kind: 'UNION', ...percentOf(own.basic) })).toBe('400 calc');
        expect(await add('House rent', percentOf(own.basic))).toBe('400 calc');
        expect(await add('House rent', { kind: 'HOUSE_RENT', calc: 'PERCENT' })).toBe('400 percentOfId');
        for (const id of [own.pf, other.basic, randomUUID()]) expect(await add('House rent', { kind: 'HOUSE_RENT', ...percentOf(id) })).toBe('400 percentOfId');

        const { id: rent, ...stored } = await addPart(own, 'House rent', { code: 'HRA', kind: 'HOUSE_RENT', ...percentOf(own.basic) });
        expect(stored).toMatchObject({ kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE', calc: 'PERCENT', percentOfId: own.basic });
        const { id: travel } = await addPart(own, 'Travel', { code: 'TRAVEL', kind: 'TRAVEL' });
        expect(await refusal(change(own, travel, percentOf(rent)))).toBe('400 percentOfId');
        expect(await refusal(change(own, travel, percentOf(travel)))).toBe('400 percentOfId');
        // Others are taken from it, so it stays an amount and in use.
        await expect(change(own, own.basic, percentOf(travel))).rejects.toMatchObject({ status: 409, response: { code: 'PERCENT_OF_IT', details: { parts: [{ id: rent, name: 'House rent' }] } } });
        await expect(change(own, own.basic, { isActive: false })).rejects.toMatchObject({
          status: 409, response: { code: 'PERCENT_OF_IT', message: 'House rent is a percentage of this part. Change or switch that one off first.', details: { parts: [{ id: rent, name: 'House rent' }] } },
        });
        await change(own, rent, percentOf(travel));
        await change(own, rent, { calc: 'FIXED' });
        // One that only has its name changed is not asked again.
        await change(own, rent, percentOf(own.basic));
        await change(own, rent, { name: 'Rent' });
        expect(await story(own, own.owner, /PART|COMPONENT/)).toEqual([
          'PAY_PART_ADDED: component - > HRA, name - > House rent, type - > EARNING, kind - > HOUSE_RENT, wageGroup - > ALLOWANCE, calc - > PERCENT, percentOf - > BASIC',
          'PAY_PART_ADDED: component - > TRAVEL, name - > Travel, type - > EARNING, kind - > TRAVEL, wageGroup - > ALLOWANCE',
          'COMPONENT_CHANGED: component - > HRA, percentOf BASIC > TRAVEL',
          'COMPONENT_CHANGED: component - > HRA, calc PERCENT > FIXED, percentOf TRAVEL > -',
          'COMPONENT_CHANGED: component - > HRA, calc FIXED > PERCENT, percentOf - > BASIC',
          'COMPONENT_CHANGED: component - > HRA, name House rent > Rent',
        ]);
      });

      it('one that was switched off is switched on again only when its other part is in use, and that part stays an amount', async () => {
        const own = await payCompany();
        const { id: rent } = await addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) });
        const { id: travel } = await addPart(own, 'Travel', { kind: 'TRAVEL', ...percentOf(own.basic) });
        await expect(change(own, own.basic, { isActive: false })).rejects.toMatchObject({
          status: 409, response: { message: 'House rent and Travel are a percentage of this part. Change or switch them off first.', details: { parts: [{ id: rent, name: 'House rent' }, { id: travel, name: 'Travel' }] } },
        });
        await change(own, travel, { calc: 'FIXED' });
        await change(own, rent, { isActive: false });
        expect(await refusal(change(own, own.basic, percentOf(travel)))).toBe('409 PERCENT_OF_IT');
        await change(own, own.basic, { isActive: false });
        await expect(change(own, rent, { isActive: true })).rejects.toMatchObject({ status: 400, response: { message: 'Basic pay is switched off. Switch it on first.', details: { field: 'percentOfId' } } });
        await change(own, own.basic, { isActive: true });
        expect(await change(own, rent, { isActive: true })).toMatchObject({ isActive: true, calc: 'PERCENT', percentOfId: own.basic });
      });

      it('is switched off or created in the same moment as its other part, and never stays without it', async () => {
        const own = await payCompany();
        const results = await Promise.all([addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) }), change(own, own.basic, { isActive: false })].map(refusal));
        expect(results.filter((result) => result === 'done')).toHaveLength(1);
        expect(await prisma.salaryComponent.count({ where: { companyId: own.companyId, isActive: true, percentOf: { isActive: false } } })).toBe(0);
      });

      it('the way there and back: an amount goes on until the first percentage, and comes back with every rupee', async () => {
        const own = await payCompany();
        const { id: rent } = await addPart(own, 'House rent', { code: 'HRA', kind: 'HOUSE_RENT' });
        await setPay(own, own.basic, 18_000, '2026-01-01');
        await setPay(own, own.pf, 1_800, '2026-01-01');
        await setPay(own, rent, 7_200, '2026-01-01');
        expect(await runOf(own, 2027, 1)).toBe('23400.00');
        await change(own, rent, percentOf(own.basic));
        expect(await payOf(own, rent)).toEqual(['7200 from 2026-01-01']);
        expect(await refusal(setPay(own, rent, 40, JANUARY, PERCENT))).toBe('409 PERCENT_FROM_START');

        await start(own, '2027-01');
        expect(await refusal(setPay(own, own.basic, 40, JANUARY, PERCENT))).toBe('400 amount');
        expect(await refusal(setPay(own, rent, 40, JANUARY))).toBe('400 amount');
        expect(await refusal(setPay(own, rent, 40, '2026-12-31', PERCENT))).toBe('400 effectiveFrom');
        expect(await setPay(own, rent, 40, JANUARY, PERCENT)).toMatchObject({ unit: 'PERCENT', amount: new Prisma.Decimal(40), reason: 'As agreed', component: { percentOf: { name: 'Basic pay' } } });
        expect(await payOf(own, rent)).toEqual(['7200 from 2026-01-01 to 2026-12-31', '40% from 2027-01-01']);
        // Somebody has one now, so the part stays what it is.
        for (const dto of [{ calc: 'FIXED' }, percentOf((await addPart(own, 'Travel', { kind: 'TRAVEL' })).id)] as const) expect(await refusal(change(own, rent, dto))).toBe('409 PART_HAS_LINES');
        await expect(setPay(own, rent, 7_500, '2026-12-01')).rejects.toMatchObject({
          status: 409, response: { code: 'PERCENT_FOLLOWS', message: 'House rent is 40% of Basic pay from 1 January 2027 on. Take that line out first.' },
        });
        expect(await runOf(own, 2026, 12)).toBe('23400.00');

        const { id: raise } = await setPay(own, rent, 45, '2027-02-01', PERCENT);
        const { id: again } = await setPay(own, rent, 42.5, JANUARY, PERCENT);
        expect(await payOf(own, rent)).toEqual(['7200 from 2026-01-01 to 2026-12-31', '42.5% from 2027-01-01 to 2027-01-31', '45% from 2027-02-01']);
        const lines = { status: 409, response: { code: 'PERCENT_LINES', message: 'Asha has a percentage in their pay, and the payroll of before would pay it in rupees. Take these lines out first.', details: { people: [{ id: own.employeeId, name: 'Asha' }] } } };
        await expect(takeBack(own)).rejects.toMatchObject(lines);
        // One that has ended would still be paid for its days.
        await endPay(own, raise, '2027-01-31');
        await endPay(own, again, '2027-01-20');
        await expect(takeBack(own)).rejects.toMatchObject(lines);
        await endPay(own, again, '2026-12-31');
        // The first one had only made place for the next.
        expect(await payOf(own, rent)).toEqual(['7200 from 2026-01-01 to 2026-12-31', '40% from 2027-01-01']);
        await expect(takeBack(own)).rejects.toMatchObject(lines);
        const [{ id: first }] = await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId: own.employeeId, unit: 'PERCENT', voidedAt: null } });
        await endPay(own, first, '2026-12-31');
        expect(await payOf(own, rent)).toEqual(['7200 from 2026-01-01']);
        expect((await story(own, own.owner, /PAY_(SET|ENDED|TAKEN)/)).slice(4)).toEqual([
          'PAY_SET: component - > HRA, percent - > 40, percentOf - > BASIC, effectiveFrom - > 2027-01-01 (As agreed)',
          'PAY_SET: component - > HRA, percent - > 45, percentOf - > BASIC, effectiveFrom - > 2027-02-01 (As agreed)',
          'PAY_SET: component - > HRA, percent - > 42.5, percentOf - > BASIC, effectiveFrom - > 2027-01-01 (As agreed)',
          'PAY_TAKEN_OUT: component - > HRA, percent 45 > -, percentOf BASIC > -, effectiveFrom 2027-02-01 > - (Typed wrong)',
          'PAY_ENDED: component - > HRA, percent 42.5 > -, percentOf BASIC > -, effectiveFrom 2027-01-01 > -, effectiveTo - > 2027-01-20 (Typed wrong)',
          'PAY_TAKEN_OUT: component - > HRA, percent 42.5 > -, percentOf BASIC > -, effectiveFrom 2027-01-01 > - (Typed wrong)',
          'PAY_TAKEN_OUT: component - > HRA, percent 40 > -, percentOf BASIC > -, effectiveFrom 2027-01-01 > - (Typed wrong)',
        ]);

        await takeBack(own);
        // The lines that the start had ended are as they were, with the reason they were typed with.
        expect(await payOf(own, own.pf)).toEqual(['1800 from 2026-01-01']);
        expect(await prisma.employeeSalaryStructureLine.findFirstOrThrow({ where: { employeeId: own.employeeId, componentId: own.pf } })).toMatchObject({ reason: 'As agreed', endedOn: null });
        expect(await runOf(own, 2027, 1)).toBe('23400.00');
        // Typed as an amount again while there is no start, it is paid as one.
        await setPay(own, rent, 7_500, '2027-02-01');
        expect(await runOf(own, 2027, 2)).toBe('23700.00');
      });

      it('an amount that an older server puts in the place of a percentage does not let the start go', async () => {
        const own = await payCompany();
        const { id: rent } = await addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) });
        await start(own, '2027-01');
        const { id } = await setPay(own, rent, 40, JANUARY, PERCENT);
        // It knows no units: its line is an amount, and it replays the others.
        await as(own, () => prisma.$transaction(async (tx) => {
          const line = { companyId: own.companyId, employeeId: own.employeeId, componentId: rent };
          await tx.employeeSalaryStructureLine.update({ where: { id }, data: { endReason: 'CORRECTED', supersededAt: new Date() } });
          await tx.employeeSalaryStructureLine.create({ data: { ...line, amount: 7_500, payType: 'MONTHLY', typedOn: parseDay('2026-12-28'), effectiveFrom: parseDay(JANUARY) } });
        }));
        expect(await payOf(own, rent)).toEqual(['7500 from 2027-01-01']);
        expect(await refusal(takeBack(own))).toBe('409 PERCENT_LINES');
      });

      it('a percentage that is typed in the moment in which the start is taken back: one of them is refused', async () => {
        const own = await payCompany();
        const { id: rent } = await addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) });
        await start(own, '2027-01');
        const results = await Promise.all([setPay(own, rent, 40, JANUARY, PERCENT), takeBack(own)].map(refusal));
        expect([['done', '409 PERCENT_LINES'], ['409 PERCENT_FROM_START', 'done']]).toContainEqual(results);
      });

      it('every change of pay says why, and says so without the new payroll to nobody', async () => {
        const own = await payCompany();
        const body = { componentId: own.basic, amount: 18_000, effectiveFrom: '2026-01-01' };
        await expect(as(own, () => payroll.addStructureLine(own.owner, own.employeeId, body))).rejects.toMatchObject({
          status: 400, response: { message: 'Write why the pay changes. HR on the website asks for it, on the tab Salary of the person.', details: { field: 'reason' } },
        });
        const { id } = await setPay(own, own.basic, 18_000, '2026-01-01');
        expect(await refusal(as(own, () => payroll.removeStructureLine(own.owner, id, '2026-12-31')))).toBe('400 reason');

        await flags.setEnabled(own.companyId, 'hr-payroll', false);
        for (const more of [{ reason: 'As agreed' }, PERCENT, { unit: 'AMOUNT' } as const]) expect(await refusal(as(own, () => payroll.addStructureLine(own.owner, own.employeeId, { ...body, ...more })))).toBe('403 PAYROLL_OFF');
        expect(await refusal(endPay(own, id, '2026-12-31'))).toBe('403 PAYROLL_OFF');
        for (const dto of [{ calc: 'FIXED' }, { percentOfId: own.basic }] as const) expect(await refusal(change(own, own.pf, dto))).toBe('403 PAYROLL_OFF');
        await as(own, () => payroll.addStructureLine(own.owner, own.employeeId, { ...body, amount: 19_000 }));
        expect(await payOf(own, own.basic)).toEqual(['19000 from 2026-01-01']);
      });

      it('are shown as such also after the new payroll is switched off, when nobody can type an amount in their place', async () => {
        const own = await payCompany();
        const { id: rent } = await addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) });
        await start(own, '2027-01');
        await setPay(own, rent, 40, JANUARY, PERCENT);
        await flags.setEnabled(own.companyId, 'hr-payroll', false);
        expect(await as(own, () => payroll.getEmployeeStructure(own.owner, own.employeeId))).toMatchObject([{ unit: 'PERCENT', amount: new Prisma.Decimal(40), component: { percentOf: { name: 'Basic pay' } } }]);
        const amount = (effectiveFrom: string) => refusal(setPay(own, rent, 40, effectiveFrom, { reason: undefined }));
        expect([await amount('2027-02-01'), await amount('2026-12-01')]).toEqual(['409 PAYROLL_PAUSED', '409 PERCENT_FOLLOWS']);
      });
    });

    describe('the page of a person', () => {
      it('shows the lines with what a percentage comes to, a whole month, and what is open from the first month on', async () => {
        const own = await payCompany();
        const { id: rent } = await addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) });
        await prisma.employee.update({ where: { id: own.employeeId }, data: { dateOfBirth: parseDay('1990-05-10') } });
        await setPay(own, own.basic, 18_000, '2026-01-01', { user: own.hr });
        expect(await payPage(own)).toEqual({
          version: 0, canChange: true, tellsEsi: true, payType: 'MONTHLY', firstMonth: null, withoutKind: [], waits: false, changes: [], facts: { disabilityFrom: null, notPaidFrom: null, notPaidReason: null, ptFreeReason: 'By the rule' }, tax: { free: true, halfYears: [] },
          lines: [expect.objectContaining({ unit: 'AMOUNT', amount: '18000', percentOf: null, inRupees: null, reason: 'As agreed', by: 'Meena', state: 'CURRENT' })],
          wholeMonth: { day: '2026-12-28', pay: '18000.00', wages: '18000.00', hours: null },
          pf: { covers: [], open: { month: '2027-01', cover: 'PF_AND_PENSION', until: null, why: '₹18,000 a month counts, at most ₹25,000.', asksBefore: false } },
          esi: { covers: [], open: { month: '2027-01', cover: 'IN', until: null, why: '₹18,000 a month counts, at most ₹21,000.', asksBefore: false } },
        });
        expect((await payPage(own, own.owner, own.employeeId, '2027-04')).pf?.open).toMatchObject({ month: '2027-04' });
        for (const month of ['2026-09', '2028-01']) expect(await refusal(payPage(own, own.owner, own.employeeId, month))).toBe('400 month');

        await start(own, '2027-02');
        await setPay(own, rent, 40, '2027-02-01', PERCENT);
        await setPay(own, own.basic, 20_000, '2027-03-01');
        const page = await payPage(own, own.owner, own.employeeId, '2027-04');
        expect(page).toMatchObject({ firstMonth: '2027-02', pf: { covers: [{ month: '2027-02', state: 'CURRENT', cover: 'PF_AND_PENSION', by: 'Suganya' }], open: null }, esi: { covers: [{ month: '2027-02', state: 'CURRENT', cover: 'IN' }], open: null } });
        // On its first day, when the basic pay is still 18,000.
        expect(page.lines.filter(({ componentId }) => componentId === rent)).toMatchObject([{ unit: 'PERCENT', amount: '40', percentOf: 'Basic pay', inRupees: '7200.00', state: 'UPCOMING' }]);
        at('2027-03-05');
        expect(await payPage(own)).toMatchObject({ wholeMonth: { day: '2027-03-05', pay: '28000.00', wages: '20000.00' } });
      });

      it('names the parts without a kind, and a company that is not registered has nothing to decide', async () => {
        const own = await payCompany();
        const { id: special } = await addPart(own, 'Special pay');
        await setPay(own, special, 5_000, '2026-01-01');
        expect(await payPage(own)).toMatchObject({ wholeMonth: null, withoutKind: ['Special pay'], pf: { open: { cover: null, why: expect.stringContaining('Special pay has no kind yet') } } });
        await prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { pfRegistered: false, pfCode: null, pfSince: null, esiRegistered: null, esiCode: null, esiSince: null } });
        expect(await payPage(own)).toMatchObject({ pf: null, esi: null });
        for (const decide of [setPf(own, {}), setEsi(own, {})]) expect(await refusal(decide)).toBe('409 NOT_REGISTERED');
        expect(await list(own)).toMatchObject({ open: 0, people: [{ pf: null, esi: null }] });
      });
    });

    describe('decisions', () => {
      it('are stored for a month with what was proposed, and the second one for it takes the place of the first', async () => {
        const own = await payCompany();
        await setPay(own, own.basic, 18_000, '2026-01-01');
        await expect(setPf(own, { cover: 'OUT' })).rejects.toMatchObject({ status: 400, response: { message: 'Write why you decide this.', details: { field: 'reason' } } });
        expect(await setPf(own, { cover: 'OUT', reason: 'Apprentice' })).toMatchObject({ version: 1, pf: { covers: [{ month: '2027-01', state: 'CURRENT', cover: 'OUT', ...CEILING, reason: 'Apprentice', by: 'Suganya' }], open: null } });
        expect(await setPf(own, { version: 1, employeeOn: 'FULL_PAY', reason: 'Asked for in writing' })).toMatchObject({ version: 2, pf: { covers: [{ cover: 'PF_AND_PENSION', employeeOn: 'FULL_PAY', employerOn: 'CEILING' }] } });
        expect(await setEsi(own, { version: 2 }, own.hr)).toMatchObject({ version: 3, esi: { covers: [{ month: '2027-01', cover: 'IN', until: null, reason: null, by: 'Meena' }], open: null } });
        expect(await prisma.hrPfCover.findMany({ where: { employeeId: own.employeeId } })).toMatchObject([{ month: parseDay(JANUARY), proposed: 'PF_AND_PENSION' }]);
        expect(await story(own, own.owner, /PF|ESI/)).toEqual([
          'PAY_PF_SET: month - > 2027-01, pfCover - > OUT, employeeOn - > CEILING, employerOn - > CEILING (Apprentice)',
          'PAY_PF_SET: month - > 2027-01, pfCover OUT > PF_AND_PENSION, employeeOn CEILING > FULL_PAY (Asked for in writing)',
          'PAY_ESI_SET: month - > 2027-01, esiCover - > IN',
        ]);
      });

      it('are for a month from the first one or the joining day on, up to 12 months ahead', async () => {
        const own = await payCompany();
        const refused = async (month: string, employeeId = own.employeeId) => [await refusal(setPf(own, { month }, own.owner, employeeId)), await refusal(setEsi(own, { month }, own.owner, employeeId))];
        for (const month of ['2026-09', '2028-01']) expect(await refused(month)).toEqual(['400 month', '400 month']);
        const newcomer = await hire(own, 'Chitra', { joiningDate: parseDay('2027-03-15') });
        expect(await refused('2027-02', newcomer)).toEqual(['400 month', '400 month']);
        await start(own, '2027-04');
        expect(await refused('2027-03')).toEqual(['400 month', '400 month']);
        await expect(setPf(own, { month: '2027-03' })).rejects.toMatchObject({ response: { message: 'Choose a month from April 2027 to December 2027.' } });
        expect(await refusal(setPf(own, { month: '2027-12' }))).toBe('done');
      });

      it('two at the same moment: one is saved, the other hears who was first', async () => {
        const own = await payCompany();
        await setPay(own, own.basic, 18_000, '2026-01-01');
        const both = await Promise.all([setPf(own, {}), setEsi(own, {}, own.hr)].map(refusal));
        expect(both.sort()).toEqual(['409 CHANGED_MEANWHILE', 'done']);
        expect(await prisma.hrPersonStatutory.findMany({ where: { companyId: own.companyId } })).toMatchObject([{ version: 1 }]);
        await expect(setFacts(own, { disabilityFrom: JANUARY }, own.hr)).rejects.toMatchObject({ status: 409, response: { code: 'CHANGED_MEANWHILE', details: { by: expect.any(String) } } });
      });

      it('both sides on full pay stay there when pension ends at 58', async () => {
        const own = await payCompany();
        await setPay(own, own.basic, 30_000, '2026-01-01');
        await prisma.employee.update({ where: { id: own.employeeId }, data: { dateOfBirth: parseDay('1969-01-14') } });
        // 58 in January: the server only asks about that month.
        await setPf(own, { employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY', reason: 'Asked for in writing' });
        await setEsi(own, { cover: 'OUT', version: 1 });
        await startNow(own, '2027-01');
        at('2027-01-10');
        const open = await list(own, own.hr, { show: 'open' });
        expect(open.people).toMatchObject([{ pf: { now: 'PF_AND_PENSION', open: { month: '2027-02', cover: 'PF_ONLY', why: '58 since 14 January 2027, so pension has ended.' } }, esi: { open: null } }]);
        expect(await accept(own, proposed(open), own.hr)).toEqual({ saved: 1, left: [] });
        expect((await payPage(own)).pf).toMatchObject({ covers: [{ month: '2027-02', state: 'COMING', cover: 'PF_ONLY', employeeOn: 'FULL_PAY', employerOn: 'FULL_PAY', reason: null }, { month: '2027-01', state: 'CURRENT' }], open: null });
      });

      it('facts: a disability raises the limit, whoever is not paid here is not asked about, and nothing new writes nothing', async () => {
        const own = await payCompany();
        await setPay(own, own.basic, 23_000, '2026-01-01');
        expect((await payPage(own)).esi?.open).toMatchObject({ cover: null });
        expect((await setFacts(own, { disabilityFrom: '2026-12-01' })).esi?.open).toMatchObject({ cover: 'IN', why: '₹23,000 a month counts, at most ₹25,000, the limit with a disability.' });
        const partner = { disabilityFrom: '2026-12-01', notPaidFrom: '2026-11', notPaidReason: 'Partner' };
        expect(await refusal(setFacts(own, { ...partner, notPaidReason: null, version: 1 }))).toBe('400 notPaidReason');
        for (const notPaidFrom of ['2026-09', '2028-01', '2027-13']) expect(await refusal(setFacts(own, { ...partner, notPaidFrom, version: 1 }))).toBe('400 notPaidFrom');
        expect(await setFacts(own, { ...partner, version: 1 })).toMatchObject({ version: 2, facts: partner, pf: { open: null }, esi: { open: null } });
        expect(await setFacts(own, { ...partner, version: 2 })).toMatchObject({ version: 2 });
        // The month from before the first one stays, and the other fact can still be changed.
        await startNow(own, '2027-01');
        expect(await setFacts(own, { ...partner, disabilityFrom: null, version: 2 })).toMatchObject({ version: 3, facts: { ...partner, disabilityFrom: null } });
        expect(await setFacts(own, { notPaidReason: 'Forgotten', version: 3 })).toMatchObject({ facts: { notPaidFrom: null, notPaidReason: null }, pf: { open: { month: '2027-01' } } });
        expect(await story(own, own.owner, /FACTS/)).toEqual([
          'PERSON_FACTS_SET: disabilityFrom - > 2026-12-01', 'PERSON_FACTS_SET: notPaidFrom - > 2026-11, notPaidReason - > Partner', 'PERSON_FACTS_SET: disabilityFrom 2026-12-01 > -',
          'PERSON_FACTS_SET: notPaidFrom 2026-11 > -, notPaidReason Partner > -',
        ]);
      });

      it('who pays maternity leave is kept with its day, and stays when another fact changes', async () => {
        const own = await payCompany();
        const mine = await hire(own, 'Meena', { userId: own.hr.id });
        const boss = await hire(own, 'Director', { payHiddenAt: new Date() });
        const granted = await login(own.companyId, 'Ravi', RoleName.ACCOUNTANT);
        const say = (paidBy: 'COMPANY' | 'ESI', version: number, user = own.hr, employeeId = own.employeeId) => refusal(as(own, () => pay.setMaternity(user, employeeId, { paidBy, version })));
        const stored = () => prisma.hrPersonStatutory.findUnique({ where: { employeeId: own.employeeId }, select: { version: true, maternityPaidBy: true, maternitySaidOn: true } });
        expect([await say('ESI', 0, own.hr, mine), await say('ESI', 0, own.hr, boss), await say('ESI', 0, granted)]).toEqual(['403 OWN_RECORD', '403 PAY_HIDDEN', '403 PEOPLE_READ_ONLY']);
        // Only that the person is free from the tax stands there, from the start.
        expect(await stored()).toEqual({ version: 0, maternityPaidBy: null, maternitySaidOn: null });
        expect(await say('ESI', 0)).toBe('done');
        expect(await stored()).toEqual({ version: 1, maternityPaidBy: 'ESI', maternitySaidOn: expect.any(Date) });
        expect(await say('COMPANY', 0)).toBe('409 CHANGED_MEANWHILE');
        expect(await say('COMPANY', 1)).toBe('done');
        await setFacts(own, { disabilityFrom: '2026-12-01', version: 2 });
        expect(await stored()).toEqual({ version: 3, maternityPaidBy: 'COMPANY', maternitySaidOn: expect.any(Date) });
        expect((await story(own, own.owner, /FACTS/)).slice(0, 2)).toEqual(['PERSON_FACTS_SET: maternityPaidBy - > ESI', 'PERSON_FACTS_SET: maternityPaidBy ESI > COMPANY']);
        // Whoever only has the right to pay reads nothing of it.
        expect(await story(own, granted, /FACTS/)).toEqual([]);
      });

      it('nobody but the Owner changes their own record, nobody but the Owner a hidden one, and nobody else decides at all', async () => {
        const own = await payCompany();
        const mine = await hire(own, 'Meena', { userId: own.hr.id });
        const boss = await hire(own, 'Director', { payHiddenAt: new Date() });
        const granted = await login(own.companyId, 'Ravi', RoleName.ACCOUNTANT);
        const by = (user: RequestUser, employeeId: string) => Promise.all([setPf(own, {}, user, employeeId), setEsi(own, {}, user, employeeId), setFacts(own, { disabilityFrom: JANUARY }, user, employeeId)].map(refusal));
        expect(await by(own.hr, mine)).toEqual(Array(3).fill('403 OWN_RECORD'));
        expect(await by(own.hr, boss)).toEqual(Array(3).fill('403 PAY_HIDDEN'));
        // Not with the right to manage pay either.
        expect(await by(granted, own.employeeId)).toEqual(Array(3).fill('403 PEOPLE_READ_ONLY'));
        expect(await refusal(accept(own, [{ employeeId: own.employeeId, version: 0, pf: null, esi: null }], granted))).toBe('403 PEOPLE_READ_ONLY');
        expect(await refusal(payPage(own, own.hr, boss))).toBe('403 PAY_HIDDEN');
        expect([(await payPage(own, own.hr, mine)).canChange, (await payPage(own, own.hr)).canChange, (await payPage(own, granted)).canChange]).toEqual([false, true, false]);
        expect(await prisma.hrPersonStatutory.count({ where: { companyId: own.companyId, version: { gt: 0 } } })).toBe(0);
        expect(await refusal(setPf(own, {}, own.owner, boss))).toBe('done');
      });
    });

    describe('who is in PF and in ESI, for the whole company', () => {
      it('the start waits until everybody is decided, and names a hidden person only to the Owner', async () => {
        const own = await payCompany();
        await setPay(own, own.basic, 18_000, '2026-01-01');
        const boss = await hire(own, 'Director', { payHiddenAt: new Date() });
        await setPay(own, own.basic, 90_000, '2026-01-01', { employeeId: boss });
        // Nobody has pay to decide about here, so he stops nothing.
        await hire(own, 'Without pay');
        await enterTotals(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-01');
        const openPoint = (who: string) => [{ code: 'COVERS_OPEN', text: `Nobody has decided yet about PF or ESI of ${who}.`, link: '/hr/payroll/covers?month=2027-01&show=open' }];
        const missingFor = async (user: RequestUser) => (await as(own, () => setup.get(user, '2027-01'))).missing;
        const tellsAll = async (...users: RequestUser[]) => { const told = []; for (const user of users) told.push((await as(own, () => setup.get(user, '2027-01'))).tellsCovers); return told; };
        const accountant = await login(own.companyId, 'Ravi', RoleName.ACCOUNTANT);
        // HR knows that the pay of somebody is hidden, and not whether they are decided.
        expect(await tellsAll(own.owner, own.hr, accountant)).toEqual([true, false, false]);
        expect(await missingFor(own.owner)).toEqual(openPoint('Asha and Director'));
        expect(await missingFor(own.hr)).toEqual(openPoint('Asha'));
        expect(await missingFor(accountant)).toEqual([]);
        await expect(startNow(own, '2027-01')).rejects.toMatchObject({ response: { code: 'NOT_READY', details: { open: [{ code: 'SETUP_OPEN', text: openPoint('Asha and Director')[0].text, link: openPoint('')[0].link }] } } });

        const forHr = await list(own, own.hr);
        expect(forHr.people.map(({ employee }) => employee.name)).toEqual(['Asha', 'Without pay']);
        expect(JSON.stringify(forHr)).not.toContain('isPayHidden');
        const open = await list(own, own.owner, { show: 'open' });
        // The page of a run, which hidden people are not in, leaves them out by it.
        expect(open.people.map(({ isPayHidden }) => isPayHidden)).toEqual([undefined, true]);
        expect(open).toMatchObject({ month: '2027-01', open: 2, people: [{ employee: { name: 'Asha' }, pay: '18000.00', wages: '18000.00', mayDecide: true }, { employee: { name: 'Director' }, pay: '90000.00' }] });
        // About the director the server can only ask, so there is nothing to accept.
        expect(await accept(own, proposed(open))).toEqual({ saved: 1, left: [] });
        expect(await missingFor(own.owner)).toEqual(openPoint('Director'));
        await setPf(own, { cover: 'OUT' }, own.owner, boss);
        await setEsi(own, { cover: 'OUT', version: 1 }, own.owner, boss);
        // The same once everybody is decided.
        expect(await tellsAll(own.owner, own.hr, accountant)).toEqual([true, false, false]);
        expect(await startNow(own, '2027-01')).toMatchObject({ firstMonth: '2027-01', missing: [] });
        await prisma.employee.update({ where: { id: boss }, data: { payHiddenAt: null } });
        expect(await tellsAll(own.hr, accountant)).toEqual([true, false]);
      });

      it('somebody who leaves in the first month, and a raise from a first month to come, are there for that month', async () => {
        const own = await payCompany();
        at('2027-01-03');
        await prisma.employee.update({ where: { id: own.employeeId }, data: { exitDate: parseDay('2027-01-20') } });
        await setPay(own, own.basic, 18_000, '2026-01-01');
        const bala = await hire(own, 'Bala');
        await setPay(own, own.basic, 19_500, '2026-01-01', { employeeId: bala });
        await setPay(own, own.basic, 30_000, '2027-04-01', { employeeId: bala });
        const namesIn = async (month: string) => (await list(own, own.owner, { month, show: 'open' })).people.map(({ employee, esi }) => `${employee.name} ${esi?.open?.month} ${esi?.open?.cover}`);
        expect(await namesIn('2027-01')).toEqual(['Asha 2027-01 IN', 'Bala 2027-01 IN']);
        expect(await namesIn('2027-04')).toEqual(['Bala 2027-04 OUT']);
        const april = await list(own, own.owner, { month: '2027-04', show: 'open' });
        // The pay of that month, not of today.
        expect(april.people).toMatchObject([{ pay: '30000.00', pf: { open: { cover: null } } }]);
        await setPf(own, { month: '2027-04', cover: 'PF_ONLY' }, own.owner, bala);
        await setEsi(own, { month: '2027-04', cover: 'OUT', version: 1 }, own.owner, bala);
        // Asha is gone by then.
        expect(await startNow(own, '2027-04')).toMatchObject({ firstMonth: '2027-04' });
      });

      it('many proposals are accepted at once, and whoever cannot be saved stops nobody else', async () => {
        const own = await payCompany();
        const people = { mine: await hire(own, 'Meena', { userId: own.hr.id }), bala: await hire(own, 'Bala'), chitra: await hire(own, 'Chitra'), devi: await hire(own, 'Devi'), esha: await hire(own, 'Esha') };
        for (const employeeId of [own.employeeId, ...Object.values(people)]) await setPay(own, own.basic, 18_000, '2026-01-01', { employeeId });
        const shown = proposed(await list(own, own.hr, { show: 'open' }));
        expect((await list(own, own.hr)).people.map(({ employee, mayDecide }) => [employee.name, mayDecide])).toEqual([['Asha', true], ['Bala', true], ['Chitra', true], ['Devi', true], ['Esha', true], ['Meena', false]]);
        await setPf(own, { cover: 'OUT', reason: 'Never' }, own.owner, people.bala);
        // Since the list was opened two have other pay: nobody can say any more whether Chitra is in PF, or Esha in ESI.
        await setPay(own, own.basic, 40_000, '2026-01-01', { employeeId: people.chitra });
        await setPay(own, own.basic, 23_000, '2026-01-01', { employeeId: people.esha });
        const stranger = randomUUID();
        const { saved, left } = await accept(own, [...shown.map((one) => (one.employeeId === people.chitra ? { ...one, esi: null } : one)), { employeeId: stranger, version: 0, pf: null, esi: null }], own.hr);
        expect(saved).toBe(2);
        expect(Object.fromEntries(left.map(({ employeeId, text }) => [employeeId, text]))).toEqual({
          [people.bala]: 'Suganya changed this after you opened the page. Reload it.', [people.chitra]: 'Something else is proposed now. Load the list again.', [people.esha]: 'Something else is proposed now. Load the list again.',
          [people.mine]: expect.stringContaining('This is your own record.'), [stranger]: 'Employee not found',
        });
        expect(await accept(own, [{ employeeId: own.employeeId, version: 1, pf: null, esi: null }])).toEqual({ saved: 0, left: [] });
        // PF and ESI of one person are one step.
        expect(await prisma.hrPersonStatutory.findMany({ where: { companyId: own.companyId, employeeId: { in: [own.employeeId, people.devi] } } })).toMatchObject([{ version: 1 }, { version: 1 }]);
        expect((await list(own, own.owner, { show: 'open' })).people.map(({ employee }) => employee.name)).toEqual(['Bala', 'Chitra', 'Esha', 'Meena']);
      });

      it('a proposal with another last day than the shown one is not accepted', async () => {
        const own = await payCompany();
        await setPay(own, own.basic, 18_000, '2026-01-01');
        await start(own, '2027-01');
        at('2027-03-30');
        const { id } = await setPay(own, own.basic, 23_000, '2027-03-01');
        const shown = proposed(await list(own, own.hr, { show: 'open' }));
        expect(shown).toMatchObject([{ esi: { month: '2027-03', cover: 'UNTIL_PERIOD_END', until: '2027-03-31' } }]);
        // The same raise is entered again in the next half-year.
        at('2027-04-01');
        await endPay(own, id, '2027-02-28');
        at('2027-04-02');
        await setPay(own, own.basic, 23_000, '2027-03-01');
        expect(await accept(own, shown, own.hr)).toEqual({ saved: 0, left: [{ employeeId: own.employeeId, text: 'Something else is proposed now. Load the list again.' }] });
        expect(await accept(own, proposed(await list(own, own.hr, { show: 'open' })), own.hr)).toMatchObject({ saved: 1 });
        expect((await payPage(own)).esi?.covers[0]).toMatchObject({ month: '2027-03', until: '2027-09-30' });
      });

      it('something unexpected for one person stops nobody else, and a decision that is stored counts as saved', async () => {
        const own = await payCompany();
        const [bala, chitra] = [await hire(own, 'Bala'), await hire(own, 'Chitra')];
        for (const employeeId of [own.employeeId, bala, chitra]) await setPay(own, own.basic, 18_000, '2026-01-01', { employeeId });
        const logged = jest.spyOn(Logger.prototype, 'error').mockImplementation(() => undefined);
        const { recordHrChange } = hrHistory;
        const write = jest.spyOn(hrHistory, 'recordHrChange').mockImplementation(async (tx, user, entry) => {
          if (entry.employeeId === bala) throw new Error('Failing row contains (18000.00)');
          return recordHrChange(tx, user, entry);
        });
        const shown = proposed(await list(own));
        expect(shown.map(({ employeeId }) => employeeId)).toEqual([own.employeeId, bala, chitra]);
        try {
          expect(await accept(own, shown)).toEqual({ saved: 2, left: [{ employeeId: bala, text: 'This could not be finished. Load the list again.' }] });
          expect(logged.mock.calls).toEqual([[expect.stringContaining(bala)]]);
          expect(JSON.stringify(logged.mock.calls)).not.toContain('18000');
          expect((await list(own, own.owner, { show: 'open' })).people.map(({ employee }) => employee.name)).toEqual(['Bala']);
          write.mockRestore();

          const withoutLog = new CoversService(prisma, { logRequired: async () => { throw new Error('No audit log'); } } as never, new HrOffice(flags));
          const rest = proposed(await list(own, own.owner, { show: 'open' }));
          expect(await as(own, () => withoutLog.accept(own.owner, { people: rest }))).toEqual({ saved: 1, left: [] });
          expect(logged).toHaveBeenCalledTimes(2);
          expect((await list(own)).open).toBe(0);
        } finally {
          write.mockRestore();
          logged.mockRestore();
        }
      });

      it('the start in the same moment as pay, a decision or a fact: each is done or refused by its rule, and what is stored fits', async () => {
        const both = async (work: (own: Pay, rent: string) => Promise<unknown>) => {
          const own = await payCompany();
          const { id: rent } = await addPart(own, 'House rent', { kind: 'HOUSE_RENT', ...percentOf(own.basic) });
          await setPay(own, own.basic, 18_000, '2026-01-01');
          await decideCovers(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-01');
          const [started, other] = await Promise.all([startNow(own, '2027-01'), work(own, rent)].map(refusal));
          const { firstMonth } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
          expect(firstMonth).toEqual(started === 'done' ? parseDay(JANUARY) : null);
          return { own, started, other };
        };
        const percentage = await both((own, rent) => setPay(own, rent, 40, JANUARY, PERCENT));
        expect(percentage.started).toBe('done');
        expect(['done', '409 PERCENT_FROM_START']).toContain(percentage.other);
        expect(await prisma.employeeSalaryStructureLine.count({ where: { companyId: percentage.own.companyId, unit: 'PERCENT' } })).toBe(percentage.other === 'done' ? 1 : 0);

        // With the raise ESI is open again, so the start hears of it or was first.
        const raise = await both((own) => setPay(own, own.basic, 40_000, JANUARY));
        expect(raise.other).toBe('done');
        expect(['done', '409 NOT_READY']).toContain(raise.started);

        const decision = await both((own) => setPf(own, { month: '2026-12', cover: 'OUT', reason: 'x' }));
        expect(decision.started).toBe('done');
        expect(['done', '400 month']).toContain(decision.other);
        expect(await prisma.hrPfCover.count({ where: { companyId: decision.own.companyId, month: parseDay('2026-12-01') } })).toBe(decision.other === 'done' ? 1 : 0);

        expect(await both((own) => setFacts(own, { disabilityFrom: JANUARY }))).toMatchObject({ started: 'done', other: 'done' });
      });

      it('200 people take as many queries as 3, and at most 23', async () => {
        const own = await payCompany();
        const crowd = async (count: number) => {
          const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId: own.companyId, employeeCode: `C-${++seq}`, name: `Worker ${seq}` }));
          await prisma.employee.createMany({ data: staff });
          await freeFromTax(prisma, own.companyId, ...staff.map(({ id }) => id));
          const line = { companyId: own.companyId, componentId: own.basic, amount: 18_000, payType: 'MONTHLY', typedOn: parseDay('2026-01-01'), effectiveFrom: parseDay('2026-01-01') } as const;
          await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ ...line, employeeId: id })) });
        };
        const queriesOf = async (count: number) => {
          queries = 0;
          expect((await list(own)).open).toBe(count);
          return queries;
        };
        await crowd(3);
        await queriesOf(3);
        const few = await queriesOf(3);
        await crowd(197);
        expect(await queriesOf(200)).toBe(few);
        expect(few).toBeLessThanOrEqual(23);
      });
    });

    describe('what only the Owner and HR see', () => {
      const reads = async (of: Pay, name: string, role: RoleName, marks: Partial<RequestUser> = {}) => ({ ...(await login(of.companyId, name, role)), permissions: ['employee:read', 'employee:write', 'payroll:read'], ...marks });
      const COVERS_AND_FACTS = /PF|ESI|FACTS/;

      it('others who see pay are told nothing about ESI of anybody, in no month', async () => {
        const own = await payCompany();
        // Asha has a disability. Bala got a raise in December, and Chitra had the same pay all the time.
        const [bala, chitra] = [await hire(own, 'Bala'), await hire(own, 'Chitra')];
        const others = [await reads(own, 'Ravi', RoleName.ACCOUNTANT), await reads(own, 'Admin', RoleName.ADMIN, { seesPay: true })];
        const seenBy = async (user: RequestUser, employeeId: string, month?: string) => {
          const { lines: _lines, pf, ...page } = await payPage(own, user, employeeId, month);
          return { ...page, pf: pf?.covers.map(({ month: from, state, cover, reason }) => ({ from, state, cover, reason })), open: pf?.open };
        };
        /** Everything that others can read about ESI is the same for everybody, whatever is decided. */
        const expectNothing = async (...months: (string | undefined)[]) => {
          for (const user of others) {
            for (const month of [undefined, ...months]) {
              const [first, ...rest] = [await seenBy(user, own.employeeId, month), await seenBy(user, bala, month), await seenBy(user, chitra, month)];
              expect(first).toMatchObject({ version: 0, canChange: false, tellsEsi: false, esi: null, facts: null, open: null });
              for (const other of rest) expect(other).toEqual(first);
              const all = await list(own, user, { month });
              expect(all).toMatchObject({ tellsEsi: false, open: 0 });
              expect(all.people.map(({ employee: _employee, ...person }) => person)).toEqual(Array(3).fill({ version: 0, mayDecide: false, pay: '23000.00', wages: '23000.00', hours: null, pf: { now: 'PF_AND_PENSION', open: null }, esi: null, tax: null }));
              expect((await list(own, user, { month, show: 'open' })).people).toEqual([]);
            }
            expect(await story(own, user, /ESI|FACTS/)).toEqual([]);
            expect(await as(own, () => setup.get(user, '2027-04'))).toMatchObject({ missing: [], tellsCovers: false });
          }
        };

        at('2026-11-25');
        await setPay(own, own.basic, 18_000, '2026-01-01', { employeeId: bala });
        for (const employeeId of [own.employeeId, chitra]) await setPay(own, own.basic, 23_000, '2026-01-01', { employeeId });
        at('2026-12-28');
        await setPay(own, own.basic, 23_000, '2026-12-01', { employeeId: bala });
        // First only for a month ahead.
        for (const employeeId of [own.employeeId, bala, chitra]) await setPf(own, { month: '2027-04' }, own.owner, employeeId);
        await expectNothing('2027-04');
        await setFacts(own, { disabilityFrom: '2026-12-01', version: 1 });
        await setEsi(own, { month: '2027-04', version: 2 });
        await setEsi(own, { month: '2027-04', cover: 'OUT', version: 1 }, own.owner, bala);
        await expectNothing('2027-04');
        await setEsi(own, { version: 3 });
        await setEsi(own, { cover: 'UNTIL_PERIOD_END', version: 2 }, own.owner, bala);
        await setEsi(own, { cover: 'OUT', version: 1 }, own.owner, chitra);
        await expectNothing('2027-04');
        await startNow(own, '2027-01');
        for (const day of ['2027-01-10', '2027-03-31', '2027-04-01']) { at(day); await expectNothing(); }
        // A disability that is entered later changes nothing for them either.
        await setFacts(own, { disabilityFrom: '2027-04-01', version: 2 }, own.owner, chitra);
        expect(await accept(own, proposed(await list(own, own.owner, { show: 'open' })).filter(({ employeeId }) => employeeId === chitra))).toEqual({ saved: 1, left: [] });
        await expectNothing();

        const forHr = await list(own, own.hr);
        expect(forHr.tellsEsi).toBe(true);
        expect(forHr.people.map(({ esi }) => esi?.now)).toEqual(['IN', 'OUT', 'IN']);
        expect(await payPage(own, own.hr, bala)).toMatchObject({ tellsEsi: true, esi: { covers: [{ month: '2027-04', cover: 'OUT' }, { month: '2027-01', cover: 'UNTIL_PERIOD_END', until: '2027-03-31' }] } });
      });

      it('in the history others read decisions about PF without a reason, and nothing about ESI or the facts', async () => {
        const own = await payCompany();
        const admin = await reads(own, 'Ravi', RoleName.ADMIN, { seesPay: true });
        await setPay(own, own.basic, 18_000, '2026-01-01');
        await setFacts(own, { disabilityFrom: '2026-12-01', notPaidFrom: '2027-06', notPaidReason: 'Partner' });
        await setPf(own, { cover: 'OUT', reason: 'Health', version: 1 });
        await setEsi(own, { version: 2 });
        await setPay(own, own.basic, 26_000, '2027-02-01');
        await setEsi(own, { month: '2027-02', cover: 'UNTIL_PERIOD_END', version: 3 });
        await setEsi(own, { month: '2027-03', cover: 'OUT', reason: 'Health', version: 4 });
        expect(await story(own, own.hr, COVERS_AND_FACTS)).toEqual([
          'PERSON_FACTS_SET: disabilityFrom - > 2026-12-01, notPaidFrom - > 2027-06, notPaidReason - > Partner',
          'PAY_PF_SET: month - > 2027-01, pfCover - > OUT, employeeOn - > CEILING, employerOn - > CEILING (Health)',
          'PAY_ESI_SET: month - > 2027-01, esiCover - > IN',
          'PAY_ESI_SET: month - > 2027-02, esiCover IN > UNTIL_PERIOD_END, until - > 2027-03-31',
          'PAY_ESI_SET: month - > 2027-03, esiCover UNTIL_PERIOD_END > OUT, until 2027-03-31 > - (Health)',
        ]);
        const forOthers = ['PAY_PF_SET: month - > 2027-01, pfCover - > OUT, employeeOn - > CEILING, employerOn - > CEILING'];
        for (const day of ['2026-12-28', '2027-02-10', '2027-04-05']) {
          at(day);
          expect(await story(own, admin, COVERS_AND_FACTS)).toEqual(forOthers);
        }
        // Nor does a page of the list have fewer lines, or say that there is more.
        const page = await as(own, () => history.list(admin, { kind: 'pay', take: 3 }));
        expect({ actions: page.data.map(({ action }) => action), hasMore: page.meta.hasMore }).toEqual({ actions: ['PAY_SET', 'PAY_PF_SET', 'PAY_SET'], hasMore: false });
        // Also when the HR role is switched off again.
        await flags.setEnabled(own.companyId, 'hr-office', false);
        expect(await story(own, { ...admin, seesPay: undefined }, COVERS_AND_FACTS)).toEqual(forOthers);
      });

      it('the audit log is the same whether somebody has a disability or not', async () => {
        /** A person whose pay goes above the limit, and everything that is decided about them. */
        const logOf = async (hasDisability: boolean) => {
          const own = await payCompany();
          await setPay(own, own.basic, 18_000, '2026-01-01');
          if (hasDisability) await setFacts(own, { disabilityFrom: '2026-12-01' });
          await accept(own, proposed(await list(own)));
          await startNow(own, '2027-01');
          at('2027-02-10');
          await setPay(own, own.basic, 23_000, '2027-02-01');
          const open = proposed(await list(own, own.owner, { show: 'open' }));
          expect(open).toHaveLength(hasDisability ? 0 : 1);
          if (open.length) expect(await accept(own, open)).toMatchObject({ saved: 1 });
          at('2026-12-28');
          const rows = await prisma.auditLog.findMany({ where: { companyId: own.companyId }, orderBy: { createdAt: 'asc' } });
          expect(JSON.stringify(rows)).not.toMatch(/agreed|disability|2026-12-01|18000|18_000|ESI|esi"/i);
          return rows.map(({ entityType, entityId, newValues }) => {
            const { lineId: _lineId, ...values } = newValues as Record<string, unknown>;
            return { entityType, isAbout: entityId === own.employeeId ? 'the person' : entityId === own.companyId ? 'the company' : entityId, values };
          });
        };
        const [first, second] = [await logOf(true), await logOf(false)];
        expect(first).toEqual(second);
        // Of a decision it says only that there was one about PF, and not about whom.
        expect(first.filter(({ values }) => values.event === 'PF_DECIDED')).toEqual([{ entityType: 'PAY_COVERS', isAbout: 'the company', values: { event: 'PF_DECIDED' } }]);
      });

      it('another company reads and changes nothing of it', async () => {
        const [own, other] = [await payCompany(), await payCompany()];
        await setPay(own, own.basic, 18_000, '2026-01-01');
        await setPf(own, {});
        const theirs = (call: () => Promise<unknown>) => refusal(as(other, call));
        expect(await theirs(() => pay.of(other.owner, own.employeeId))).toBe('404');
        expect(await theirs(() => pay.setPf(other.owner, own.employeeId, { month: '2027-01', cover: 'OUT', ...CEILING, reason: 'x', version: 1 }))).toBe('404');
        expect(await theirs(() => pay.setFacts(other.owner, own.employeeId, { disabilityFrom: JANUARY, notPaidFrom: null, notPaidReason: null, version: 1 }))).toBe('404');
        expect(await accept(other, [{ employeeId: own.employeeId, version: 1, pf: null, esi: { month: '2027-01', cover: 'IN', until: null } }])).toEqual({ saved: 0, left: [{ employeeId: own.employeeId, text: 'Employee not found' }] });
        expect((await list(other)).people.map(({ employee }) => employee.id)).toEqual([other.employeeId]);
        expect(await payPage(own)).toMatchObject({ version: 1, pf: { covers: [{ cover: 'PF_AND_PENSION' }] }, esi: { covers: [] } });
      });
    });
  });
});

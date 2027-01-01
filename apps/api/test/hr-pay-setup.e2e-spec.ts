import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, Prisma, RoleName, type SalaryPartKind, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import type { HrHistoryKind } from '../src/modules/employees/hr-history.dto';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrSettingsService } from '../src/modules/hr-settings/hr-settings.service';
import { PAY_LAW } from '../src/modules/hr-settings/law-rows.testing';
import { formatDay, NOT_CORRECTED, parseDay } from '../src/modules/payroll/pay-lines';
import type { CreateSalaryComponentDto } from '../src/modules/payroll/dto/create-salary-component.dto';
import type { UpdateSalaryComponentDto } from '../src/modules/payroll/dto/update-salary-component.dto';
import { FIRST_PAY_MONTH, monthStart } from '../src/modules/payroll/pay-months';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { LocalBodiesService } from '../src/modules/payroll/setup/local-bodies.service';
import { PART_KINDS } from '../src/modules/payroll/setup/pay-parts';
import type { ConfirmLocalBodyDto, SavePaySetupDto, StartPayrollDto } from '../src/modules/payroll/setup/pay-setup.dto';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { ShopsService } from '../src/modules/shops/shops.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { decideCovers, enterTotals, freeFromTax, stored, PAY_SWITCHES, payReady } from './helpers/pay-ready';

const [SETUP, PAYSLIP_MONTHS] = ['20270724000000_hr_pay_setup', '20270724001000_hr_payslip_months'].map((name) => join(__dirname, '../prisma/migrations', name, 'migration.sql'));

/** Payroll as the release before the migration had it: three runs with a payslip each, in tables with only what the migration uses and the amounts. */
const OLD_PAYROLL = `
  CREATE TYPE "SalaryComponentType" AS ENUM ('EARNING', 'DEDUCTION');
  CREATE TABLE companies (id uuid PRIMARY KEY);
  CREATE TABLE shops (id uuid PRIMARY KEY);
  CREATE TABLE salary_components (id uuid PRIMARY KEY, type "SalaryComponentType");
  CREATE TABLE hr_shop_rules (shop_id uuid PRIMARY KEY);
  CREATE TABLE hr_law_values (state text, key text, valid_from date, value jsonb, source text, checked_on date, UNIQUE (state, key, valid_from));
  CREATE TABLE payroll_runs (id uuid PRIMARY KEY, company_id uuid, period_year integer, period_month integer,
    gross_total numeric(14, 2), deductions_total numeric(14, 2), net_total numeric(14, 2));
  CREATE UNIQUE INDEX payroll_runs_company_id_period_year_period_month_key ON payroll_runs (company_id, period_year, period_month);
  CREATE TABLE payslips (id uuid PRIMARY KEY, run_id uuid, employee_id uuid, gross numeric(14, 2), deductions numeric(14, 2), net numeric(14, 2));
  ALTER TABLE payroll_runs ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
  ALTER TABLE payslips ENABLE ROW LEVEL SECURITY, FORCE ROW LEVEL SECURITY;
  CREATE POLICY every_company ON payroll_runs USING (current_setting('app.allow_unscoped_access', true) = 'true');
  CREATE POLICY every_company ON payslips USING (current_setting('app.allow_unscoped_access', true) = 'true');
  INSERT INTO payroll_runs SELECT gen_random_uuid(), gen_random_uuid(), year, month, 18000.33, 2160.05, 15840.28 FROM (VALUES (2026, 11), (2026, 12), (2027, 1)) AS months (year, month);
  INSERT INTO payslips SELECT gen_random_uuid(), id, gen_random_uuid(), gross_total, deductions_total, net_total FROM payroll_runs;`;

/** Status with the code or the named field of a refusal, or 'done'. */
const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
  if (!error.getStatus) throw error;
  const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
  return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
});

/** What a company enters for the new payroll, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Pay setup (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let setup: PaySetupService;
  let places: LocalBodiesService;
  let settings: HrSettingsService;
  let history: HrHistoryService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; shopId: string; employeeId: string; owner: RequestUser; hr: RequestUser };

  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `PS${tag}${n}`, companyName: `Pay ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const shopId = await openShop(companyId, 'Main');
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    return { companyId, shopId, employeeId: await hire(companyId, { shopId }), owner, hr };
  }
  async function login(companyId: string, name: string, role: RoleName, marks: { isHr?: boolean } = {}): Promise<RequestUser> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id, email } = await prisma.user.create({ data: { name, email: `ps-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, ...marks } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], ...marks };
  }
  const openShop = async (companyId: string, shopName: string) =>
    (await prisma.shop.create({ data: { companyId, shopNumber: `PS-${tag}-${++seq}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ps-${tag.toLowerCase()}-${seq}@e2e.local` } })).id;
  const hire = async (companyId: string, more: Partial<Prisma.EmployeeUncheckedCreateInput> = {}) =>
    (await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha', ...more } })).id;
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of the history. */
  const as = <T>({ companyId, owner }: Company, fn: (owner: RequestUser) => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn(owner));
  };
  /** Noon in India on a day. Only the clock: the database driver needs its timers. */
  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);

  const switchOn = async ({ companyId }: Company) => { for (const feature of PAY_SWITCHES) await flags.setEnabled(companyId, feature, true); };
  const ready = (of: Company) => payReady(prisma, flags, { ...of, userId: of.owner.id });
  /** A part of the history, oldest first: "PAY_ENDED: component - > PF, amount 1800.00 > - (why)". The lines of one step have one time, and come in any order. */
  const story = async (of: Company, kind: HrHistoryKind = 'pay', user = of.owner) => (await as(of, () => history.list(user, { kind, take: 100 }))).data.reverse()
    .map(({ action, changes, reason }) => `${action}: ${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);
  /** Opens the run of a month such as '2026-12'. */
  const openRun = (of: Company, month: string) => as(of, (owner) => payroll.createRun(owner, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }));
  const build = async (of: Company, runId: string) => (await as(of, (owner) => payroll.generate(owner, runId))).netTotal;
  /** With the new payroll each change of pay says why. Without it nobody is asked. */
  const reasonIn = async ({ companyId }: Company) => ((await flags.isEnabled(companyId, 'hr-payroll')) ? 'As agreed' : undefined);
  /** From the day on; the line that was stored. */
  const setPay = async (of: Company, componentId: string, amount: number, effectiveFrom: string, employeeId = of.employeeId) => {
    const reason = await reasonIn(of);
    return stored(await as(of, (owner) => payroll.addStructureLine(owner, employeeId, { componentId, amount, effectiveFrom, reason })));
  };
  /** Ends a line, or takes it out as a mistake with a day before its first one. */
  const endPay = async (of: Company, lineId: string, lastDay: string) => {
    const reason = await reasonIn(of);
    return as(of, (owner) => payroll.removeStructureLine(owner, lineId, lastDay, reason));
  };
  /** What somebody gets or gives of a part: "1800 per month from 2026-01-01 to 2026-12-31" */
  const payOf = async (of: Company, componentId: string, employeeId = of.employeeId) =>
    (await prisma.employeeSalaryStructureLine.findMany({ where: { employeeId, componentId, ...NOT_CORRECTED }, orderBy: { effectiveFrom: 'asc' } }))
      .map(({ amount, payType, effectiveFrom, effectiveTo }) => `${amount} per ${payType === 'HOURLY' ? 'hour' : 'month'} from ${formatDay(effectiveFrom)}${effectiveTo ? ` to ${formatDay(effectiveTo)}` : ''}`);

  const setupOf = (of: Company, month?: string) => as(of, (owner) => setup.get(owner, month));
  /** With the version that the page has now, as the calls below. */
  const save = async (of: Company, more: Partial<SavePaySetupDto> = {}) => {
    const { version, defaultShopId, pfRegistered, pfCode, pfSince, esiRegistered, esiCode, esiSince } = await setupOf(of);
    return as(of, (owner) => setup.save(owner, { defaultShopId, pfRegistered, pfCode, pfSince, esiRegistered, esiCode, esiSince, version, ...more }));
  };
  /** Once it is decided who is in PF and in ESI, for a month that can be the first one. */
  const start = async (of: Company, firstMonth: string, more: Partial<StartPayrollDto> = {}) => {
    if (firstMonth >= FIRST_PAY_MONTH) await decideCovers(prisma, { companyId: of.companyId, userId: of.owner.id }, firstMonth);
    const { version } = await setupOf(of);
    return as(of, (owner) => setup.start(owner, { firstMonth, endOldDeductions: false, deleteDrafts: false, version, ...more }));
  };
  const takeBack = async (of: Company, bringBack: boolean) => {
    const { version } = await setupOf(of);
    return as(of, (owner) => setup.takeBackStart(owner, bringBack, version));
  };
  /** The codes of what is open, from a start that is refused. */
  const openPoints = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => (error.getResponse() as { details: { open: { code: string }[] } }).details.open.map(({ code }) => code));

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    // The switches are those of the database.
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    setup = new PaySetupService(prisma, audit, payroll, new PayrollBooks(payrollPortStub()));
    places = new LocalBodiesService(prisma, audit);
    settings = new HrSettingsService(prisma, audit, office);
    history = new HrHistoryService(prisma, office);
  });
  beforeEach(() => { at('2026-12-28'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  describe('runs and payslips', () => {
    it('a payslip that an older server writes without its month gets that of the run', async () => {
      const own = await company();
      const { companyId, employeeId } = own;
      const other = await hire(companyId);
      const months = await as(own, () => prisma.$transaction(async (tx) => {
        const { id: runId } = await tx.payrollRun.create({ data: { companyId, periodYear: 2026, periodMonth: 11 } });
        await tx.$executeRaw`INSERT INTO payslips (id, run_id, company_id, employee_id) VALUES (gen_random_uuid(), ${runId}::uuid, ${companyId}::uuid, ${employeeId}::uuid)`;
        await tx.payslip.create({ data: { runId, companyId, employeeId: other, forYear: 2026, forMonth: 10 } });
        return tx.payslip.findMany({ where: { runId }, orderBy: { forMonth: 'desc' }, select: { employeeId: true, forYear: true, forMonth: true } });
      }));
      expect(months).toEqual([{ employeeId, forYear: 2026, forMonth: 11 }, { employeeId: other, forYear: 2026, forMonth: 10 }]);
    });

    it('a month has one monthly run and one of the Owner beside it, and any number of others', async () => {
      const { companyId } = await company();
      const run = (more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) => prisma.payrollRun.create({ data: { companyId, periodYear: 2026, periodMonth: 11, ...more } });
      const twice = { code: 'P2002' };
      // As an older server makes it, which knows none of the new columns.
      expect(await run()).toMatchObject({ method: 'SIMPLE', type: 'MONTHLY', ownerOnly: false, rules: null, wageMethod: null, pfAdmin: new Prisma.Decimal(0), entryNo: 0 });
      await expect(run()).rejects.toMatchObject(twice);
      await expect(run({ method: 'FULL' })).rejects.toMatchObject(twice);
      await run({ method: 'FULL', ownerOnly: true });
      await expect(run({ method: 'FULL', ownerOnly: true })).rejects.toMatchObject(twice);
      for (const type of ['LEAVER', 'LEAVER', 'EXTRA', 'EXTRA'] as const) await run({ method: 'FULL', type, ...(type === 'LEAVER' && { lastDay: parseDay('2026-11-20') }) });
      await run({ periodMonth: 12 });
    });

    it('a run made the old way has nothing of the new one', async () => {
      const { companyId } = await company();
      const newer: Partial<Prisma.PayrollRunUncheckedCreateInput>[] = [{ type: 'LEAVER', lastDay: parseDay('2026-11-20') }, { type: 'EXTRA' }, { ownerOnly: true }, { rules: {} }, { wageMethod: 'CASH' }, { pfAdmin: 500 }, { entryNo: 1 }];
      for (const more of newer) {
        const run = { companyId, periodYear: 2026, periodMonth: 11, ...more };
        expect([more, await refusedBy(prisma.payrollRun.create({ data: run }))]).toEqual([more, 'payroll_runs_simple_check']);
        await prisma.payrollRun.create({ data: { ...run, method: 'FULL' } });
        await prisma.payrollRun.deleteMany({ where: { companyId } });
      }
    });

    it('the migrations keep every amount of the runs that exist, and the second one alone gives each payslip the month of its run', async () => {
      const done = new Error('done');
      // In a schema of its own, and rolled back.
      await prisma.$transaction(async (tx) => {
        const script = (sql: string) => tx.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
        /** 'true' opens the rows of every company, '' closes them. */
        const access = (value: 'true' | '') => tx.$executeRaw`SELECT set_config('app.allow_unscoped_access', ${value}, true)`;
        const stored = () => tx.$queryRaw<Record<'run' | 'payslip', Record<string, unknown>>[]>`
          SELECT to_jsonb(r) AS run, to_jsonb(p) AS payslip FROM payslips p JOIN payroll_runs r ON r.id = p.run_id ORDER BY p.id`;
        const schema = `"${randomUUID()}"`;
        await tx.$executeRawUnsafe(`CREATE SCHEMA ${schema}`);
        await tx.$executeRawUnsafe(`SET LOCAL search_path TO ${schema}`);
        await script(OLD_PAYROLL);
        const before = await stored();
        expect(before).toHaveLength(3);
        const startValues = { method: 'SIMPLE', type: 'MONTHLY', owner_only: false, rules: null, wage_method: null, pf_admin: 0, entry_no: 0 };
        const between = before.map(({ run, payslip }) => ({ run: { ...run, ...startValues } as Record<string, unknown>, payslip }));
        const after = between.map(({ run, payslip }) => ({ run, payslip: { ...payslip, for_year: run.period_year, for_month: run.period_month } }));
        for (const [file, expected] of [[SETUP, between], [PAYSLIP_MONTHS, after], [SETUP, after], [PAYSLIP_MONTHS, after]] as const) {
          // As at a release, where nothing but the migration itself opens the rows.
          await access('');
          await script(readFileSync(file, 'utf8'));
          await access('true');
          expect(await stored()).toEqual(expected);
        }
        throw done;
      }, { timeout: 60_000 }).catch((error: unknown) => { if (error !== done) throw error; });
    });
  });

  describe('the setup', () => {
    /** Makes a row of each table, complete but for what a test gives it. */
    const rowsOf = ({ companyId, shopId }: Company) => ({
      part: (more: Partial<Prisma.SalaryComponentUncheckedCreateInput>) => prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Part', ...more } }),
      payroll: (more: Partial<Prisma.HrPayrollUncheckedCreateInput>) => prisma.hrPayroll.create({ data: { companyId, version: 1, changedById: randomUUID(), changedAt: new Date(), ...more } }),
      place: () => prisma.hrLocalBody.create({ data: { companyId, name: 'Madurai', kind: 'TOWN' } }),
      rate: (localBodyId: string, more: Partial<Prisma.HrLocalBodyRateUncheckedCreateInput> = {}) => prisma.hrLocalBodyRate.create({
        data: {
          companyId, localBodyId, validFrom: parseDay('2026-10-01'), amounts: [0, 135, 315, 690, 1025, 1250], document: 'Notice', documentDate: parseDay('2026-10-05'),
          confirmedById: randomUUID(), confirmedAt: new Date(), ...more,
        },
      }),
      shop: (more: Partial<Prisma.HrShopRulesUncheckedCreateInput>) => prisma.hrShopRules.create({ data: { companyId, shopId, ...more } }),
    });

    it('the database refuses a row that breaks a rule of the setup', async () => {
      const { part, payroll, place, rate, shop } = rowsOf(await company());
      const { id: placeId } = await place();
      const [pf, esi] = [{ pfCode: 'TN/1', pfSince: parseDay('2024-04-01') }, { esiCode: '51', esiSince: parseDay('2024-04-01') }];
      const bad: [string, string, () => Promise<unknown>][] = [
        ['a deduction as basic pay', 'salary_components_kind_check', () => part({ type: 'DEDUCTION', kind: 'BASIC' })],
        ['an earning as a union fee', 'salary_components_kind_check', () => part({ kind: 'UNION', wageGroup: 'FULL' })],
        ['a kind of pay without a group', 'salary_components_wage_group_check', () => part({ kind: 'BASIC' })],
        ['a group without a kind', 'salary_components_wage_group_check', () => part({ wageGroup: 'FULL' })],
        ['a deduction with a group', 'salary_components_wage_group_check', () => part({ type: 'DEDUCTION', kind: 'UNION', wageGroup: 'FULL' })],
        ['a first month from the 2nd on', 'hr_payroll_first_month_check', () => payroll({ firstMonth: parseDay('2027-01-02') })],
        ['a first month before October 2026', 'hr_payroll_first_month_check', () => payroll({ firstMonth: parseDay('2026-09-01') })],
        ['registered for PF without a code', 'hr_payroll_pf_check', () => payroll({ pfRegistered: true })],
        ['a PF code without its day', 'hr_payroll_pf_check', () => payroll({ pfRegistered: true, pfCode: 'TN/1' })],
        ['a PF code of a company that is not registered', 'hr_payroll_pf_check', () => payroll({ pfRegistered: false, ...pf })],
        ['a PF code, and nobody said whether the company is registered', 'hr_payroll_pf_check', () => payroll(pf)],
        ['registered for ESI without a code', 'hr_payroll_esi_check', () => payroll({ esiRegistered: true })],
        ['an ESI code without its day', 'hr_payroll_esi_check', () => payroll({ esiRegistered: true, esiCode: '51' })],
        ['an ESI code of a company that is not registered', 'hr_payroll_esi_check', () => payroll({ esiRegistered: false, ...esi })],
        ['a half-year from July on', 'hr_local_body_rates_valid_from_check', () => rate(placeId, { validFrom: parseDay('2026-07-01') })],
        ['a half-year from the 2nd on', 'hr_local_body_rates_valid_from_check', () => rate(placeId, { validFrom: parseDay('2026-10-02') })],
        ['five amounts', 'hr_local_body_rates_amounts_check', () => rate(placeId, { amounts: [0, 135, 315, 690, 1025] })],
        ['no amounts', 'hr_local_body_rates_amounts_check', () => rate(placeId, { amounts: [] })],
        ['a shop with a place and no state', 'hr_shop_rules_place_check', () => shop({ localBodyId: placeId })],
      ];
      for (const [what, rule, write] of bad) expect([what, await refusedBy(write())]).toEqual([what, rule]);

      // Every kind there is goes with its type and with the group it starts with.
      for (const [kind, { type, groups }] of Object.entries(PART_KINDS)) await part({ type, kind: kind as SalaryPartKind, wageGroup: groups[0] });
      await payroll({ firstMonth: parseDay('2026-10-01'), pfRegistered: true, ...pf, esiRegistered: false });
      await rate(placeId);
      await rate(placeId, { validFrom: parseDay('2027-04-01') });
      await expect(rate(placeId)).rejects.toMatchObject({ code: 'P2002' });
      await expect(place()).rejects.toMatchObject({ code: 'P2002' });
      await shop({ state: 'KA' });
    });

    it('a place that goes takes its amounts along and leaves the shop its state, and a shop that goes is no default shop any more', async () => {
      const own = await company();
      const { payroll, place, rate, shop } = rowsOf(own);
      const { id: placeId } = await place();
      await rate(placeId);
      await shop({ state: 'TN', localBodyId: placeId });
      expect(await payroll({ defaultShopId: own.shopId })).toMatchObject({ endedLines: [], firstMonth: null, pfRegistered: null });

      await prisma.hrLocalBody.delete({ where: { id: placeId } });
      expect(await prisma.hrLocalBodyRate.count({ where: { companyId: own.companyId } })).toBe(0);
      expect(await prisma.hrShopRules.findUniqueOrThrow({ where: { shopId: own.shopId } })).toMatchObject({ state: 'TN', localBodyId: null });
      await prisma.shop.delete({ where: { id: own.shopId } });
      expect(await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } })).toMatchObject({ defaultShopId: null });
    });
  });

  describe('payroll as it was, beside the new one', () => {
    /** Started by hand, with a month such as '2027-01'. */
    async function started(month: string): Promise<Company> {
      const own = await company();
      await ready(own);
      await prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { firstMonth: monthStart(month) } });
      return own;
    }
    /** A run of the new payroll with one payslip, that has a typed line. */
    async function newRun({ companyId, employeeId }: Company, more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) {
      const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', ...more } });
      const { id: payslipId } = await prisma.payslip.create({ data: { runId, companyId, employeeId, forYear: 2027, forMonth: 1 } });
      const { id: lineId } = await prisma.payslipLine.create({ data: { payslipId, name: 'Bonus', type: 'EARNING', amount: 500, isManual: true } });
      return { runId, payslipId, lineId };
    }

    it('makes the runs of the months before the first month, and the new one from it on', async () => {
      const own = await started('2027-01');
      expect(await openRun(own, '2026-12')).toMatchObject({ status: 'DRAFT', periodYear: 2026, periodMonth: 12 });
      await openRun(own, '2027-01');
      expect(await prisma.payrollRun.findMany({ where: { companyId: own.companyId }, orderBy: { periodMonth: 'asc' }, select: { periodMonth: true, method: true } })).toEqual([{ periodMonth: 1, method: 'FULL' }, { periodMonth: 12, method: 'SIMPLE' }]);
      await flags.setEnabled(own.companyId, 'hr-payroll', false);
      expect(await refusal(openRun(own, '2027-02'))).toBe('409 PAYROLL_PAUSED');
      expect(await refusal(openRun(own, '2026-11'))).toBe('done');
    });

    it('makes one run for a month, also when two people make it in the same moment', async () => {
      const own = await company();
      const results = await Promise.all([openRun(own, '2026-12'), openRun(own, '2026-12')].map(refusal));
      expect(results.sort()).toEqual(['409 DUPLICATE_RECORD', 'done']);
      expect(await prisma.payrollRun.count({ where: { companyId: own.companyId } })).toBe(1);
    });

    it('knows one run of a month: not one of a leaver, an extra one, or the one of the Owner', async () => {
      const own = await company();
      for (const more of [{ type: 'LEAVER', lastDay: parseDay('2026-12-11') }, { type: 'EXTRA' }, { ownerOnly: true }] as const) await newRun(own, { periodYear: 2026, periodMonth: 12, ...more });
      expect(await as(own, (owner) => payroll.listRuns(owner))).toEqual([]);
      const { id } = await openRun(own, '2026-12');
      expect((await as(own, (owner) => payroll.listRuns(owner))).map((run) => run.id)).toEqual([id]);
      expect(await as(own, (owner) => payroll.listRuns(owner, { status: 'PAID' }))).toEqual([]);
    });

    it('shows a run of the new payroll by its own rules, and one of its own without anything that came with that', async () => {
      const own = await company();
      const { basic } = await ready(own);
      await setPay(own, basic.id, 18_000, '2026-01-01');
      const { id: simpleId } = await openRun(own, '2026-12');
      await as(own, (owner) => payroll.generate(owner, simpleId));
      const { runId } = await newRun(own);
      await decideCovers(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-01');
      await freeFromTax(prisma, own.companyId, own.employeeId);
      const [simple, full] = await as(own, (owner) => Promise.all([payroll.getRun(owner, simpleId), payroll.getRun(owner, runId)]));
      expect(simple).toMatchObject({ actions: ['generate', 'review'], outOfDate: false, payslips: [{ net: new Prisma.Decimal(18_000) }] });
      // Its payslips are not what building them the old way would give.
      expect(full).toMatchObject({ method: 'FULL', status: 'DRAFT', actions: ['generate'], notCalculated: [], payGaps: [], outOfDate: true, payslips: [{ lines: [{ name: 'Bonus' }] }] });
      // Only the new payroll has more than one type of run.
      expect([full, simple].map((run) => 'type' in run && run.type)).toEqual(['MONTHLY', false]);
      for (const run of [simple, full]) {
        for (const column of ['rules', 'wageMethod', 'pfAdmin', 'entryNo', 'bookedOn', 'bookedPfAdmin', 'adminShopId']) expect(run).not.toHaveProperty(column);
        for (const column of ['forYear', 'forMonth', 'calcHash', 'printed', 'shopDays']) expect(run.payslips[0]).not.toHaveProperty(column);
      }
      // Every key, so that a column that is added to the tables cannot come along unseen.
      expect(Object.keys(simple).sort()).toEqual([
        'actions', 'approvedAt', 'approvedById', 'asksOutOfDate', 'companyId', 'createdAt', 'createdById', 'deductionsTotal', 'employeeCount', 'grossTotal', 'id', 'netTotal', 'notCalculated', 'notes', 'outOfDate', 'ownerOnlyCount',
        'paidAt', 'paidById', 'payGaps', 'paymentDate', 'paymentReference', 'payslips', 'periodMonth', 'periodYear', 'returnReason', 'returnedAt', 'returnedById', 'reviewedAt', 'reviewedById', 'status', 'updatedAt',
      ]);
      expect(Object.keys(simple.payslips[0]).sort()).toEqual(['companyId', 'deductions', 'employee', 'employeeId', 'gross', 'id', 'lines', 'net', 'runId']);
      for (const column of ['method', 'calcHash', 'ownerOnly']) expect(simple).not.toHaveProperty(column);
      expect(full).toHaveProperty('ownerOnly', false);
      for (const column of ['kind', 'source', 'inputId', 'detail']) expect(simple.payslips[0].lines[0]).not.toHaveProperty(column);
    });

    for (const status of ['DRAFT', 'REVIEW', 'APPROVED', 'PAID'] as const) it(`changes nothing in a run of the new payroll that is ${status}, while it is switched off`, async () => {
      const own = await company();
      const { runId, payslipId, lineId } = await newRun(own, { status });
      const step = (work: (owner: RequestUser) => Promise<unknown>) => refusal(as(own, work));
      const paused = '409 PAYROLL_PAUSED';
      expect(await step((owner) => payroll.generate(owner, runId))).toBe(status === 'DRAFT' ? '409 PAYROLL_PAUSED' : '409 RUN_STATUS_CHANGED');
      expect(await step((owner) => payroll.review(owner, runId))).toBe(paused);
      expect(await step((owner) => payroll.approve(owner, runId, { expectedNetTotal: '0' }))).toBe(paused);
      expect(await step((owner) => payroll.returnToDraft(owner, runId, { reason: 'Once more' }))).toBe(paused);
      expect(await step((owner) => payroll.pay(owner, runId, { expectedNetTotal: '0', paymentReference: 'B-1', paymentDate: '2026-12-28' }))).toBe('409 USE_PAYMENTS');
      expect(await step((owner) => payroll.addPayslipLine(owner, payslipId, { name: 'Gift', amount: 5 }))).toBe('409 USE_INPUTS');
      expect(await step((owner) => payroll.removePayslipLine(owner, lineId))).toBe('409 USE_INPUTS');
      expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId }, include: { payslips: { include: { lines: true } } } })).toMatchObject({ status, payslips: [{ lines: [{ id: lineId }] }] });
    });
  });

  describe('pay parts', () => {
    const change = (of: Company, id: string, dto: UpdateSalaryComponentDto) => as(of, (owner) => payroll.updateComponent(owner, id, dto));

    it('get a kind when they are added or later, with a way to count for PF and ESI, and the history has each step', async () => {
      const own = await company();
      await switchOn(own);
      const add = (dto: CreateSalaryComponentDto) => as(own, (owner) => payroll.createComponent(owner, dto));
      expect(await add({ code: 'hra', name: 'House rent', kind: 'HOUSE_RENT' })).toMatchObject({ code: 'HRA', type: 'EARNING', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' });
      const { id, ...special } = await add({ code: 'SP', name: 'Special pay' });
      expect(special).toMatchObject({ kind: null, wageGroup: null });
      expect(await refusal(change(own, id, { wageGroup: 'FULL' }))).toBe('400 wageGroup');
      expect(await change(own, id, { kind: 'SPECIAL' })).toMatchObject({ kind: 'SPECIAL', wageGroup: 'FULL' });
      expect(await change(own, id, { wageGroup: 'ALLOWANCE' })).toMatchObject({ kind: 'SPECIAL', wageGroup: 'ALLOWANCE' });
      expect(await change(own, id, { name: 'Special allowance' })).toMatchObject({ name: 'Special allowance', kind: 'SPECIAL', wageGroup: 'ALLOWANCE' });
      expect(await refusal(change(own, id, { kind: 'UNION' }))).toBe('400 kind');
      expect(await refusal(change(own, id, { wageGroup: 'NEVER' }))).toBe('400 wageGroup');
      expect(await story(own)).toEqual([
        'PAY_PART_ADDED: component - > HRA, name - > House rent, type - > EARNING, kind - > HOUSE_RENT, wageGroup - > ALLOWANCE',
        'PAY_PART_ADDED: component - > SP, name - > Special pay, type - > EARNING',
        'COMPONENT_CHANGED: component - > SP, kind - > SPECIAL, wageGroup - > FULL',
        'COMPONENT_CHANGED: component - > SP, wageGroup FULL > ALLOWANCE',
        'COMPONENT_CHANGED: component - > SP, name Special pay > Special allowance',
      ]);
    });
  });

  describe('what a company enters', () => {
    const REGISTERED = { pfRegistered: true, pfCode: 'TNMAS0012345000', pfSince: '2024-04-01', esiRegistered: false, esiCode: null, esiSince: null };

    it('is empty at first, says what is missing, and has one version for all of it', async () => {
      const own = await company();
      await switchOn(own);
      expect(await setupOf(own)).toEqual({
        version: 0, firstMonth: null, month: '2027-01', defaultShopId: null, pfRegistered: null, pfCode: null, pfSince: null, esiRegistered: null, esiCode: null, esiSince: null,
        endedPeople: null, missing: [...['DAYS_FROM', 'PF_ESI', 'DEFAULT_SHOP', 'SHOP_PLACE'].map((code) => ({ code, text: expect.any(String), link: null })), { code: 'OPENING_TOTALS', text: expect.any(String), link: '/hr/payroll/opening?month=2027-01&show=missing' }], tellsCovers: true, warnings: [],
      });
      const saved = await save(own, { ...REGISTERED, defaultShopId: own.shopId });
      expect(saved).toMatchObject({ version: 1, ...REGISTERED, defaultShopId: own.shopId, missing: [{ code: 'DAYS_FROM' }, { code: 'SHOP_PLACE' }, { code: 'OPENING_TOTALS' }] });
      // Saved as it is, it writes nothing. Without a registration there is no code and no day.
      expect(await save(own)).toEqual(saved);
      expect(await save(own, { pfRegistered: false })).toMatchObject({ version: 2, pfRegistered: false, pfCode: null, pfSince: null });
      expect(await story(own)).toEqual([
        'PAY_SETUP_CHANGED: pfRegistered - > true, pfCode - > TNMAS0012345000, pfSince - > 2024-04-01, esiRegistered - > false, defaultShop - > Main',
        'PAY_SETUP_CHANGED: pfRegistered true > false, pfCode TNMAS0012345000 > -, pfSince 2024-04-01 > -',
      ]);
      const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAY_SETUP' }, orderBy: { createdAt: 'asc' } });
      // Whoever may not see pay reads the log: the codes are only in the history.
      expect(logged.map(({ newValues }) => newValues)).toEqual([{ event: 'PAY_SETUP_CHANGED', changes: [{ field: 'defaultShop', to: 'Main' }] }, { event: 'PAY_SETUP_CHANGED', changes: [] }]);
    });

    it('names the field that is wrong', async () => {
      const own = await company();
      const [closed, elsewhere] = [await openShop(own.companyId, 'Closed'), (await company()).shopId];
      await prisma.shop.update({ where: { id: closed }, data: { isActive: false } });
      const wrong: [Partial<SavePaySetupDto>, string][] = [
        [{ pfCode: null }, 'pfCode'], [{ pfCode: '' }, 'pfCode'], [{ pfSince: null }, 'pfSince'], [{ pfSince: '2026-12-29' }, 'pfSince'],
        [{ esiRegistered: true, esiSince: '2024-04-01' }, 'esiCode'], [{ esiRegistered: true, esiCode: '51' }, 'esiSince'],
        [{ defaultShopId: closed }, 'defaultShopId'], [{ defaultShopId: elsewhere }, 'defaultShopId'], [{ defaultShopId: randomUUID() }, 'defaultShopId'],
      ];
      for (const [more, field] of wrong) expect([more, await refusal(save(own, { ...REGISTERED, ...more }))]).toEqual([more, `400 ${field}`]);
      expect(await setupOf(own)).toMatchObject({ version: 0 });
    });

    it('can still be saved when the default shop was switched off since', async () => {
      const own = await company();
      await save(own, { defaultShopId: own.shopId });
      await prisma.shop.update({ where: { id: own.shopId }, data: { isActive: false } });
      expect(await save(own, REGISTERED)).toMatchObject({ version: 2, defaultShopId: own.shopId, pfRegistered: true });
    });

    it('after the start the company stays registered and keeps a default shop, and both can be corrected', async () => {
      const own = await company();
      await ready(own);
      await start(own, '2027-01');
      expect(await refusal(save(own, { pfRegistered: false }))).toBe('409 STAYS_REGISTERED');
      expect(await refusal(save(own, { esiRegistered: null }))).toBe('409 STAYS_REGISTERED');
      expect(await refusal(save(own, { defaultShopId: null }))).toBe('409 DEFAULT_SHOP_NEEDED');
      const second = await openShop(own.companyId, 'Second');
      expect(await save(own, { pfCode: 'TNMAS0054321000', defaultShopId: second })).toMatchObject({ pfCode: 'TNMAS0054321000', defaultShopId: second });
      expect((await story(own)).at(-1)).toBe('PAY_SETUP_CHANGED: pfCode TNMAS0012345000 > TNMAS0054321000, defaultShop Main > Second');
      // A company that is not registered says so after the start too, and can register later.
      const other = await company();
      await ready(other);
      await save(other, { esiRegistered: false });
      await start(other, '2027-01');
      expect(await refusal(save(other, { esiRegistered: null }))).toBe('400 esiRegistered');
      expect(await save(other, { esiRegistered: true, esiCode: '51', esiSince: '2026-12-01' })).toMatchObject({ esiRegistered: true, esiCode: '51' });
    });

    it('the default shop is not deleted', async () => {
      const own = await company();
      const second = await openShop(own.companyId, 'Second');
      await save(own, { defaultShopId: second });
      const remove = () => as(own, (owner) => new ShopsService(prisma, {} as never, {} as never, {} as never).remove({ ...owner, tenantShopIds: [own.shopId, second] }, second));
      await expect(remove()).rejects.toThrow('it still has payroll settings.');
      await save(own, { defaultShopId: null });
      expect(await remove()).toEqual({ ok: true });
    });

    it('what is missing depends on the month, and after the start on the first one', async () => {
      at('2027-03-20');
      const own = await company();
      await ready(own);
      await prisma.hrLocalBodyRate.updateMany({ where: { companyId: own.companyId }, data: { validFrom: parseDay('2027-04-01') } });
      await enterTotals(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-04');
      expect(await setupOf(own)).toMatchObject({ month: '2027-04', missing: [] });
      expect(await setupOf(own, '2027-04')).toMatchObject({ month: '2027-04', missing: [] });
      const march = { month: '2027-03', missing: [{ code: 'PLACE_OPEN', text: 'Nobody has confirmed the amounts of Chennai for the half-year from 1 October 2026.' }, { code: 'OPENING_TOTALS' }] };
      expect(await setupOf(own, '2027-03')).toMatchObject(march);
      for (const month of ['2026-09', '2028-04', '2027', 'March']) expect(await refusal(setupOf(own, month))).toBe('400 month');
      expect(await openPoints(start(own, '2027-03'))).toEqual(['SETUP_OPEN']);
      expect(await start(own, '2027-04')).toMatchObject({ firstMonth: '2027-04', month: '2027-04', missing: [] });
      expect(await setupOf(own, '2027-03')).toMatchObject({ month: '2027-04' });
      at('2027-06-05');
      expect(await setupOf(own)).toMatchObject({ month: '2027-06' });
    });

    it('says when the company soon has to register for PF, and does not count an apprentice', async () => {
      const own = await company();
      await save(own, { ...REGISTERED, pfRegistered: false, esiRegistered: true, esiCode: '51', esiSince: '2024-04-01' });
      await prisma.employee.createMany({ data: Array.from({ length: 17 }, (_, at) => ({ companyId: own.companyId, employeeCode: `W-${at}`, name: `Worker ${at}` })) });
      expect((await setupOf(own)).warnings).toEqual(['18 people work here. From 20 on the company has to register for PF, and it stays registered with fewer.']);
      await prisma.hrJobLine.create({ data: { companyId: own.companyId, employeeId: own.employeeId, employmentType: 'FULL_TIME', apprentice: true, applied: true } });
      expect((await setupOf(own)).warnings).toEqual([]);
    });

    it('two people at the same moment: one saves, the other hears who changed it', async () => {
      const own = await company();
      const second = { ...own, owner: await login(own.companyId, 'Ravi', RoleName.OWNER) };
      const both = await Promise.allSettled([own, second].map((of) => as(of, (owner) => setup.save(owner, { ...REGISTERED, defaultShopId: null, version: 0 }))));
      expect(both.map(({ status }) => status).sort()).toEqual(['fulfilled', 'rejected']);
      const { reason } = both.find((one): one is PromiseRejectedResult => one.status === 'rejected')!;
      expect(reason.getResponse()).toMatchObject({ code: 'CHANGED_MEANWHILE', details: { by: both[0].status === 'fulfilled' ? 'Suganya' : 'Ravi', at: expect.any(String) } });
      // One version for everything: a page of the places is old now, too.
      expect(await refusal(as(own, (owner) => places.add(owner, { name: 'Madurai', kind: 'TOWN', version: 0 })))).toBe('409 CHANGED_MEANWHILE');
    });
  });

  describe('places and shops', () => {
    const listed = (of: Company) => as(of, (owner) => places.list(owner));
    const version = async (of: Company) => (await listed(of)).version;
    const add = async (of: Company, name: string, kind: 'TOWN' | 'CHENNAI' | 'VILLAGE' = 'TOWN') => as(of, async (owner) => places.add(owner, { name, kind, version: await version(of) }));
    const NOTICE = { from: '2026-10-01', amounts: [0, 135, 315, 690, 1025, 1250], document: 'Council notice 12', documentDate: '2026-10-05' };
    /** In the history. */
    const AMOUNTS = NOTICE.amounts.join(', ');
    const confirm = async (of: Company, id: string, more: Partial<ConfirmLocalBodyDto> = {}) => as(of, async (owner) => places.confirm(owner, id, { ...NOTICE, version: await version(of), ...more }));
    const remove = async (of: Company, id: string) => as(of, async (owner) => places.remove(owner, id, await version(of)));
    const place = async (of: Company, shopId: string, state: string, localBodyId: string | null) => as(of, async (owner) => places.setShopPlace(owner, shopId, { state, localBodyId, version: await version(of) }));

    it('a place is added with the amounts of the law to start from, and none that are not certain', async () => {
      const own = await company();
      expect(await listed(own)).toEqual({
        version: 0, upTo: [21_000, 30_000, 45_000, 60_000, 75_000], halfYears: ['2027-04-01', '2026-10-01'], places: [],
        shops: [{ id: own.shopId, name: 'Main', people: 1, isActive: true, state: null, localBodyId: null }],
      });
      await add(own, 'Madurai');
      await add(own, 'Salem');
      // Whatever is typed: Chennai has one name.
      const { places: all } = await add(own, 'Greater Chennai', 'CHENNAI');
      const place = { id: expect.any(String), cutMonths: [8, 1], confirmed: [] };
      expect(all).toEqual([
        { ...place, name: 'Chennai', kind: 'CHENNAI', startAmounts: [0, 180, 425, 930, 1025, 1250] },
        { ...place, name: 'Madurai', kind: 'TOWN', startAmounts: [0, 135, 315, 690, 1025, 1250] },
        { ...place, name: 'Salem', kind: 'TOWN', startAmounts: null },
      ]);
      await expect(add(own, 'MADURAI', 'VILLAGE')).rejects.toMatchObject({ status: 409, response: { code: 'NAME_TAKEN', message: '"Madurai" is in the list already.', details: { field: 'name' } } });
      // Nor does the kind matter once it is called so.
      expect((await add(await company(), ' chennai ')).places).toMatchObject([{ name: 'Chennai', kind: 'CHENNAI' }]);
      expect(await story(own)).toEqual(['PAY_PLACE_ADDED: place - > Madurai, kind - > TOWN', 'PAY_PLACE_ADDED: place - > Salem, kind - > TOWN', 'PAY_PLACE_ADDED: place - > Chennai, kind - > CHENNAI']);
    });

    it('its amounts are confirmed for a half-year with a document; the same half-year again replaces them', async () => {
      const own = await company();
      const { id } = (await add(own, 'Madurai')).places[0];
      const [first] = (await confirm(own, id)).places;
      expect(first.confirmed).toEqual([{ ...NOTICE, by: 'Suganya', at: expect.stringMatching(/^2026-12-28T/) }]);
      const raised = { amounts: [0, 200, 400, 800, 1100, 1250], document: 'Council notice 40', documentDate: '2026-12-20' };
      await confirm(own, id, { from: '2027-04-01', ...raised });
      const { version: before } = await listed(own);
      expect((await confirm(own, id, { from: '2027-04-01', ...raised })).version).toBe(before);
      const [again] = (await confirm(own, id, { document: 'Council notice 13' })).places;
      expect(again.confirmed).toMatchObject([{ from: '2027-04-01', ...raised }, { ...NOTICE, document: 'Council notice 13' }]);
      expect(await story(own)).toEqual([
        'PAY_PLACE_ADDED: place - > Madurai, kind - > TOWN',
        `PAY_PLACE_CONFIRMED: place - > Madurai, from - > 2026-10-01, amounts - > ${AMOUNTS}, checkedAgainst - > Council notice 12, documentDate - > 2026-10-05`,
        `PAY_PLACE_CONFIRMED: place - > Madurai, from - > 2027-04-01, amounts ${AMOUNTS} > 0, 200, 400, 800, 1100, 1250, checkedAgainst Council notice 12 > Council notice 40, documentDate 2026-10-05 > 2026-12-20`,
        `PAY_PLACE_CONFIRMED: place - > Madurai, from - > 2026-10-01, amounts ${AMOUNTS} > ${AMOUNTS}, checkedAgainst Council notice 12 > Council notice 13, documentDate 2026-10-05 > 2026-10-05`,
      ]);
      const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAY_SETUP' } });
      expect(JSON.stringify(logged.map(({ newValues }) => newValues))).not.toMatch(/amounts|315|Council/);
    });

    it('names what is wrong with an amount, a day or a document, and nothing is confirmed', async () => {
      const own = await company();
      const { id } = (await add(own, 'Madurai')).places[0];
      const wrong: [Partial<ConfirmLocalBodyDto>, string][] = [
        [{ amounts: [0, 135, 315, 690, 1025] }, 'amounts'], [{ amounts: [0, 135, 315, 690, 1025, 1251] }, 'amounts'], [{ amounts: [0, 315, 135, 690, 1025, 1250] }, 'amounts'],
        [{ from: '2026-04-01' }, 'from'], [{ from: '2027-10-01' }, 'from'], [{ from: '2027-01-01' }, 'from'], [{ documentDate: '2026-12-29' }, 'documentDate'],
      ];
      for (const [more, field] of wrong) expect([more, await refusal(confirm(own, id, more))]).toEqual([more, `400 ${field}`]);
      expect((await listed(own)).places[0].confirmed).toEqual([]);
    });

    it('a shop gets a state, and in Tamil Nadu a place; a place that a shop has is not removed', async () => {
      const own = await company();
      const { id } = (await add(own, 'Madurai')).places[0];
      const wrong: [string, string | null, string][] = [['XX', null, 'state'], ['tn', id, 'state'], ['TN', null, 'localBodyId'], ['KA', id, 'localBodyId']];
      for (const [state, localBodyId, field] of wrong) expect([state, await refusal(place(own, own.shopId, state, localBodyId))]).toEqual([state, `400 ${field}`]);
      expect((await place(own, own.shopId, 'TN', id)).shops).toEqual([{ id: own.shopId, name: 'Main', people: 1, isActive: true, state: 'TN', localBodyId: id }]);
      await expect(remove(own, id)).rejects.toMatchObject({ status: 409, response: { code: 'PLACE_IN_USE', message: 'Main is in Madurai. Choose another place for it first.' } });
      const { version: before } = await listed(own);
      expect((await place(own, own.shopId, 'TN', id)).version).toBe(before);
      expect((await place(own, own.shopId, 'KA', null)).shops).toMatchObject([{ state: 'KA', localBodyId: null }]);
      expect((await remove(own, id)).places).toEqual([]);
      expect((await story(own)).slice(1)).toEqual([
        'PAY_SHOP_PLACE_SET: shop - > Main, state - > TN, place - > Madurai', 'PAY_SHOP_PLACE_SET: shop - > Main, state TN > KA, place Madurai > -', 'PAY_PLACE_REMOVED: place - > Madurai, kind TOWN > -',
      ]);
    });

    it('the place of a shop leaves its check-in rules as they are', async () => {
      const own = await company();
      await prisma.hrShopRules.create({ data: { companyId: own.companyId, shopId: own.shopId, radius: 250, outside: 'REFUSE', attendanceFrom: parseDay('2026-12-01') } });
      await place(own, own.shopId, 'KA', null);
      expect(await prisma.hrShopRules.findUniqueOrThrow({ where: { shopId: own.shopId } })).toMatchObject({ radius: 250, outside: 'REFUSE', attendanceFrom: parseDay('2026-12-01'), state: 'KA' });
    });

    it('a shop that is switched off is there while its place is needed', async () => {
      const own = await company();
      await ready(own);
      await enterTotals(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-01');
      const [closed, empty, long] = [await openShop(own.companyId, 'Closed'), await openShop(own.companyId, 'Empty'), await openShop(own.companyId, 'Long ago')];
      await prisma.shop.updateMany({ where: { id: { in: [closed, empty, long] } }, data: { isActive: false } });
      const line = (employeeId: string, shopId: string, validFrom: string | null) => prisma.hrHomeShop.create({ data: { companyId: own.companyId, employeeId, shopId, validFrom: validFrom ? parseDay(validFrom) : null } });
      // On 1 October 2026 at the shop that closed, and at the main shop from December on. The professional tax goes by October.
      await line(own.employeeId, long, null);
      await line(own.employeeId, closed, '2026-03-01');
      await line(own.employeeId, own.shopId, '2026-12-01');
      expect((await setupOf(own)).missing).toMatchObject([{ code: 'SHOP_PLACE', text: 'Closed has no town or village yet.' }]);
      const { places: [{ id }], shops } = await listed(own);
      expect(shops.map(({ name, people, isActive }) => [name, people, isActive])).toEqual([['Closed', 0, false], ['Main', 1, true]]);
      await place(own, closed, 'TN', id);
      expect((await setupOf(own)).missing).toEqual([]);
      // While a month of that half-year can still be the first one, it stays in the list. A start in April is the end of that.
      at('2027-04-20');
      expect((await place(own, closed, 'KA', null)).shops.map(({ name }) => name)).toEqual(['Closed', 'Main']);
      await start(own, '2027-04');
      expect((await listed(own)).shops.map(({ name }) => name)).toEqual(['Main']);
    });

    it('and so is one that still has a place or is the default shop, so that both can be changed', async () => {
      const own = await company();
      const [old, first] = [await openShop(own.companyId, 'Old branch'), await openShop(own.companyId, 'First shop')];
      const { id } = (await add(own, 'Maduria')).places[0];
      await place(own, old, 'TN', id);
      await save(own, { defaultShopId: first });
      await prisma.shop.updateMany({ where: { id: { in: [old, first] } }, data: { isActive: false } });
      expect((await listed(own)).shops.map(({ name }) => name)).toEqual(['First shop', 'Main', 'Old branch']);
      const { id: right } = (await add(own, 'Madurai')).places[0];
      await place(own, old, 'TN', right);
      expect((await remove(own, id)).places.map(({ name }) => name)).toEqual(['Madurai']);
      await place(own, old, 'KA', null);
      await save(own, { defaultShopId: own.shopId });
      expect((await listed(own)).shops.map(({ name }) => name)).toEqual(['Main']);
    });

    it('places and shops of another company are not found', async () => {
      const [own, other] = [await company(), await company()];
      const { id } = (await add(other, 'Madurai')).places[0];
      expect(await refusal(confirm(own, id))).toBe('404');
      expect(await refusal(remove(own, id))).toBe('404');
      expect(await refusal(place(own, own.shopId, 'TN', id))).toBe('404');
      expect(await refusal(place(own, other.shopId, 'KA', null))).toBe('404');
      expect(await listed(own)).toMatchObject({ version: 0, places: [], shops: [{ id: own.shopId }] });
      expect(await listed(other)).toMatchObject({ version: 1, places: [{ id, confirmed: [] }], shops: [{ state: null }] });
    });
  });

  describe('where the days of a month come from', () => {
    it('is chosen from the first of a month on, from October 2026 to 12 months ahead', async () => {
      const own = await company();
      await switchOn(own);
      const choose = (from: string) => as(own, (owner) => settings.set(owner, 'DAYS_FROM', { value: 'TYPED', from, reason: 'No attendance yet' }));
      const now = async () => (await as(own, (owner) => settings.list(owner))).find(({ key }) => key === 'DAYS_FROM')!.now;
      expect(await now()).toMatchObject({ value: null, text: 'Nobody has chosen yet', from: null });
      for (const from of ['2026-09-01', '2026-10-15', '2028-01-01']) expect(await refusal(choose(from))).toBe('400 from');
      expect(await choose('2027-12-01')).toMatchObject({ version: 1, now: { value: null }, coming: [{ value: 'TYPED', from: '2027-12-01' }] });
      expect(await choose('2026-10-01')).toMatchObject({ version: 2, now: { value: 'TYPED', text: 'HR types them', from: '2026-10-01', by: 'Suganya' } });
      expect(await story(own, 'setup')).toEqual([
        'SETTING_SET: setting - > DAYS_FROM, value - > TYPED, from - > 2027-12-01 (No attendance yet)',
        'SETTING_SET: setting - > DAYS_FROM, value - > TYPED, from - > 2026-10-01 (No attendance yet)',
      ]);
    });
  });

  describe('the start of the new payroll', () => {
    /** Ready to start, with 18,000 basic pay and 1,800 PF of Asha since January 2026. */
    async function paid() {
      const own = await company();
      const parts = await ready(own);
      await setPay(own, parts.basic.id, 18_000, '2026-01-01');
      const line = await setPay(own, parts.pf.id, 1_800, '2026-01-01');
      return { own, basic: parts.basic.id, pf: parts.pf.id, line: line.id };
    }
    const addPart = (of: Company, name: string, more: Partial<Prisma.SalaryComponentUncheckedCreateInput> = {}) =>
      prisma.salaryComponent.create({ data: { companyId: of.companyId, code: `P${++seq}`, name, ...more } });
    /** As it was typed for somebody paid by the hour, before the new payroll was switched on. */
    const typeHourly = ({ companyId, employeeId }: Company, componentId: string, amount: number) => prisma.employeeSalaryStructureLine.create({
      data: { companyId, employeeId, componentId, amount, payType: 'HOURLY', typedOn: parseDay('2026-01-01'), effectiveFrom: parseDay('2026-01-01') },
    });
    const UNION = { type: 'DEDUCTION', kind: 'UNION' } as const;
    const ENDED = { endOldDeductions: true };
    const why = '(The new payroll starts in January 2027)';
    const back = '(The start of the new payroll was taken back)';

    it('ends the old deductions, once somebody says so, and leaves the months before as they are', async () => {
      const { own, basic, pf } = await paid();
      const { id: december } = await openRun(own, '2026-12');
      expect(await build(own, december)).toBe('16200.00');
      await expect(start(own, '2027-01')).rejects.toMatchObject({
        status: 409,
        response: {
          code: 'NOT_READY', message: 'The new payroll cannot start in January 2027 yet.',
          details: { open: [{ code: 'OLD_DEDUCTIONS', text: '1 person still has a typed PF, ESI, tax or advance deduction from 1 January 2027 on. It would be taken twice.', link: null }] },
        },
      });
      expect(await start(own, '2027-01', ENDED)).toMatchObject({ version: 2, firstMonth: '2027-01', month: '2027-01', endedPeople: 1, missing: [] });
      expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-12-31']);
      expect(await payOf(own, basic)).toEqual(['18000 per month from 2026-01-01']);
      expect(await build(own, december)).toBe('16200.00');
      expect((await story(own)).slice(2).sort()).toEqual([
        'PAYROLL_STARTED: firstMonth - > 2027-01', `PAY_ENDED: component - > PF, amount 1800.00 > -, effectiveFrom 2026-01-01 > -, effectiveTo - > 2026-12-31 ${why}`,
      ]);
      // Another Owner is told of the pay that ended, as of every change of pay.
      const told = { where: { companyId: own.companyId, history: { reason: 'The new payroll starts in January 2027' } }, select: { kind: true, history: { select: { action: true } } } };
      expect(await prisma.hrOwnerAlert.findMany(told)).toEqual([{ kind: 'PAY', history: { action: 'PAY_ENDED' } }]);
    });

    it('is refused with everything that is open at once', async () => {
      const { own } = await paid();
      const special = await addPart(own, 'Special pay');
      const union = await addPart(own, 'Union fee', UNION);
      await setPay(own, special.id, 2_000, '2026-01-01');
      await typeHourly(own, union.id, 5);
      await openRun(own, '2027-01');
      const { id } = await openRun(own, '2027-02');
      await prisma.payrollRun.update({ where: { id }, data: { status: 'PAID' } });
      await save(own, { pfRegistered: null });
      expect(await openPoints(start(own, '2027-01'))).toEqual(['RUN_EXISTS', 'DRAFT_EXISTS', 'PART_NOT_SET', 'OLD_DEDUCTIONS', 'HOURLY_DEDUCTION', 'SETUP_OPEN']);
      expect(await openPoints(start(own, '2027-01', { ...ENDED, deleteDrafts: true }))).toEqual(['RUN_EXISTS', 'PART_NOT_SET', 'HOURLY_DEDUCTION', 'SETUP_OPEN']);
      // Nothing was ended or deleted.
      expect(await setupOf(own)).toMatchObject({ firstMonth: null });
      expect(await prisma.payrollRun.count({ where: { companyId: own.companyId } })).toBe(2);
      expect(await prisma.employeeSalaryStructureLine.count({ where: { companyId: own.companyId, OR: [{ endedOn: { not: null } }, { voidedAt: { not: null } }] } })).toBe(0);
    });

    it('is for the Owner, for one month at a time, and for a page that is not old', async () => {
      const { own } = await paid();
      const body = { firstMonth: '2027-01', endOldDeductions: true, deleteDrafts: false, version: 1 };
      expect(await refusal(as(own, () => setup.start(own.hr, body)))).toBe('403 OWNER_ONLY');
      expect(await refusal(as(own, () => setup.takeBackStart(own.hr, true, 1)))).toBe('403 OWNER_ONLY');
      expect(await refusal(takeBack(own, true))).toBe('409 NOT_STARTED');
      expect(await refusal(start(own, '2026-09'))).toBe('400 firstMonth');
      expect(await refusal(start(own, '2027-01', { ...ENDED, version: 0 }))).toBe('409 CHANGED_MEANWHILE');
      await start(own, '2027-01', ENDED);
      expect(await refusal(start(own, '2027-02', ENDED))).toBe('409 ALREADY_STARTED');
      // How many people had a deduction is for the Owner alone.
      expect((await as(own, () => setup.get(own.hr))).endedPeople).toBeNull();
    });

    it('deletes the drafts of its months, once somebody says so, and no other', async () => {
      const own = await company();
      await ready(own);
      for (const month of ['2026-12', '2027-01', '2027-02', '2027-03']) await openRun(own, month);
      expect(await openPoints(start(own, '2027-02'))).toEqual(['DRAFT_EXISTS', 'DRAFT_EXISTS']);
      await start(own, '2027-02', { deleteDrafts: true });
      expect((await as(own, (owner) => payroll.listRuns(owner))).map(({ periodYear, periodMonth }) => [periodYear, periodMonth])).toEqual([[2027, 1], [2026, 12]]);
      expect((await story(own, 'run')).sort()).toEqual(['RUN_DELETED: period - > 2027-02', 'RUN_DELETED: period - > 2027-03']);
    });

    it('the old total of a deleted draft that held hidden pay is still for the Owner alone', async () => {
      const own = await company();
      await ready(own);
      // As an older server built it: with a payslip of somebody whose pay was hidden before.
      const { id: runId } = await openRun(own, '2027-01');
      const employeeId = await hire(own.companyId, { name: 'Director', payHiddenAt: new Date(Date.now() - 60_000) });
      await prisma.payslip.create({ data: { runId, companyId: own.companyId, employeeId, forYear: 2027, forMonth: 1 } });
      await prisma.hrHistory.create({ data: { companyId: own.companyId, actorId: own.owner.id, runId, action: 'RUN_RETURNED', changes: [{ field: 'netTotal', to: '99000.00' }], createdAt: new Date(Date.now()) } });
      await start(own, '2027-01', { deleteDrafts: true });
      expect((await story(own, 'run')).sort()).toEqual(['RUN_DELETED: period - > 2027-01', 'RUN_RETURNED: netTotal - > 99000.00']);
      expect((await story(own, 'run', own.hr)).sort()).toEqual(['RUN_DELETED: period - > 2027-01', 'RUN_RETURNED: ']);
    });

    it('needs an account for every row while the books are in use, and makes those of payroll', async () => {
      const own = await company();
      await ready(own);
      await decideCovers(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-01');
      const port = payrollPortStub();
      port.books.mockResolvedValue({ startsOn: parseDay('2026-10-01') });
      const rowsWith = (canPost: boolean) => ({ rows: [{ row: 'NET_SALARY', name: 'Net salary', group: 'OWED' as const, account: null, isStart: true, canPost }], choices: { COST: [], OWED: [], DEDUCTION: [], ADVANCE: [] } });
      port.accountRows.mockResolvedValue(rowsWith(false));
      const withBooks = new PaySetupService(prisma, new AuditService(prisma), payroll, new PayrollBooks(port));
      const { version, missing } = await as(own, (owner) => withBooks.get(owner, '2027-01'));
      expect(missing).toEqual([{ code: 'BOOK_ACCOUNTS', text: 'Net salary has no account in the books yet.', link: null }]);
      const begin = () => as(own, (owner) => withBooks.start(owner, { firstMonth: '2027-01', endOldDeductions: false, deleteDrafts: false, version }));
      expect(await openPoints(begin())).toEqual(['SETUP_OPEN']);
      expect(port.makeAccounts).not.toHaveBeenCalled();
      port.accountRows.mockResolvedValue(rowsWith(true));
      await begin();
      expect(port.makeAccounts).toHaveBeenCalledWith(expect.anything(), own.companyId, own.owner.id);
    });

    it('is done once when it is asked for twice in the same moment', async () => {
      const { own } = await paid();
      await decideCovers(prisma, { companyId: own.companyId, userId: own.owner.id }, '2027-01');
      const { version } = await setupOf(own);
      const again = () => as(own, (owner) => setup.start(owner, { firstMonth: '2027-01', deleteDrafts: false, version, ...ENDED }));
      const both = await Promise.all([again(), again()].map(refusal));
      expect(both.sort()).toEqual(['409 CHANGED_MEANWHILE', 'done']);
    });

    it('and a run of its month in the same moment are never both there', async () => {
      const own = await company();
      await ready(own);
      const deleteDrafts = payroll.deleteDrafts.bind(payroll);
      let run = 'not made';
      // The start has looked for runs already, and has not saved anything yet.
      const between = jest.spyOn(payroll, 'deleteDrafts').mockImplementationOnce(async (...call) => {
        run = await refusal(openRun(own, '2027-01'));
        return deleteDrafts(...call);
      });
      const started = await refusal(start(own, '2027-01'));
      between.mockRestore();
      expect({ run, started }).toEqual({ run: 'done', started: '409 NOT_READY' });
      expect(await prisma.payrollRun.count({ where: { companyId: own.companyId } })).toBe(1);
    });

    describe('ends deductions for good', () => {
      it('an old one that a later line replaced does not come back when that line is taken out', async () => {
        const { own, pf } = await paid();
        const { id } = await setPay(own, pf, 2_000, '2026-12-01');
        await endPay(own, id, '2026-12-31');
        // Nothing counts from January on, so nobody is asked.
        expect(await start(own, '2027-01')).toMatchObject({ endedPeople: 0 });
        await endPay(own, id, '2026-11-30');
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-12-31']);
        // Without the start it would go on now, so taking the start back brings it back.
        expect(await setupOf(own)).toMatchObject({ endedPeople: 1 });
        await takeBack(own, true);
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01']);
      });

      it('nor does one that is per hour, and wages per hour go on', async () => {
        const own = await company();
        const { basic } = await ready(own);
        const union = await addPart(own, 'Union fee', UNION);
        await prisma.employee.update({ where: { id: own.employeeId }, data: { payType: 'HOURLY' } });
        await typeHourly(own, basic.id, 120);
        await typeHourly(own, union.id, 5);
        expect(await openPoints(start(own, '2027-01'))).toEqual(['HOURLY_DEDUCTION']);
        // Typed again it is per month, however the person is paid.
        const { id } = await setPay(own, union.id, 100, '2027-01-01');
        expect(await payOf(own, union.id)).toEqual(['5 per hour from 2026-01-01 to 2026-12-31', '100 per month from 2027-01-01']);
        await start(own, '2027-01');
        expect(await payOf(own, basic.id)).toEqual(['120 per hour from 2026-01-01']);
        at('2027-01-05');
        await endPay(own, id, '2026-12-31');
        expect(await payOf(own, union.id)).toEqual(['5 per hour from 2026-01-01 to 2026-12-31']);
      });

      it('nor does one of somebody whose last day is taken back, until the start is taken back too', async () => {
        const { own, pf } = await paid();
        const union = await addPart(own, 'Union fee', UNION);
        await typeHourly(own, union.id, 5);
        const bala = await hire(own.companyId, { name: 'Bala' });
        await setPay(own, pf, 1_500, '2026-01-01', bala);
        await prisma.employee.updateMany({ where: { companyId: own.companyId }, data: { exitDate: parseDay('2026-12-20') } });
        // Both have left by January, so nobody is asked and nobody is counted.
        const before = await story(own);
        expect(await start(own, '2027-01')).toMatchObject({ endedPeople: 0 });
        const endedLine = (code: string, amount: string) => `PAY_ENDED: component - > ${code}, amount ${amount} > -, effectiveFrom 2026-01-01 > -, effectiveTo - > 2026-12-31 ${why}`;
        expect((await story(own)).slice(before.length).sort()).toEqual([
          'PAYROLL_STARTED: firstMonth - > 2027-01', endedLine(union.code, '5.00'), endedLine('PF', '1500.00'), endedLine('PF', '1800.00'),
        ]);

        await prisma.employee.update({ where: { id: own.employeeId }, data: { exitDate: null } });
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-12-31']);
        expect(await payOf(own, union.id)).toEqual(['5 per hour from 2026-01-01 to 2026-12-31']);
        expect(await setupOf(own)).toMatchObject({ endedPeople: 1 });
        await takeBack(own, true);
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01']);
        expect(await payOf(own, union.id)).toEqual(['5 per hour from 2026-01-01']);
        // Bala is gone, and his last day can still be taken back too.
        expect(await payOf(own, pf, bala)).toEqual(['1500 per month from 2026-01-01']);
      });
    });

    describe('once it is in force', () => {
      it('an old deduction from its month on is refused, and one for the time before ends with it', async () => {
        const { own, pf } = await paid();
        await start(own, '2027-01', ENDED);
        for (const from of ['2027-01-01', '2027-02-15']) expect(await refusal(setPay(own, pf, 1_900, from))).toBe('409 OLD_PART');
        await flags.setEnabled(own.companyId, 'hr-payroll', false);
        expect(await refusal(setPay(own, pf, 1_900, '2027-01-01'))).toBe('409 OLD_PART');
        await setPay(own, pf, 1_900, '2026-12-01');
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-11-30', '1900 per month from 2026-12-01 to 2026-12-31']);
        expect((await story(own)).at(-1)).toBe('PAY_SET: component - > PF, amount - > 1900.00, payType - > MONTHLY, effectiveFrom - > 2026-12-01, effectiveTo - > 2026-12-31');
      });

      it('pay of a part without a kind is refused as soon as it counts from its month on', async () => {
        const { own } = await paid();
        const special = await addPart(own, 'Special pay');
        await setPay(own, special.id, 2_000, '2026-01-01');
        const wrong = await setPay(own, special.id, 2_500, '2026-12-01');
        await endPay(own, wrong.id, '2026-12-31');
        await start(own, '2027-01', ENDED);
        const before = await payOf(own, special.id);
        expect(before).toEqual(['2000 per month from 2026-01-01 to 2026-11-30', '2500 per month from 2026-12-01 to 2026-12-31']);
        const notSet = { status: 409, response: { code: 'PART_NOT_SET', message: 'Special pay has no kind yet. Set it under Pay parts first.', details: { part: { id: special.id, name: 'Special pay' } } } };
        for (const from of ['2027-01-01', '2026-06-01']) await expect(setPay(own, special.id, 3_000, from)).rejects.toMatchObject(notSet);
        // Without the wrong line the one before it would count again, without an end.
        at('2026-12-29');
        await expect(endPay(own, wrong.id, '2026-11-30')).rejects.toMatchObject(notSet);
        expect(await payOf(own, special.id)).toEqual(before);
        await as(own, (owner) => payroll.updateComponent(owner, special.id, { kind: 'SPECIAL' }));
        await endPay(own, wrong.id, '2026-11-30');
        expect(await payOf(own, special.id)).toEqual(['2000 per month from 2026-01-01']);
      });

      it('and taken while the new payroll is switched off, because nobody can set a kind then', async () => {
        const { own } = await paid();
        const special = await addPart(own, 'Special pay');
        await setPay(own, special.id, 2_000, '2026-01-01');
        const wrong = await setPay(own, special.id, 2_500, '2026-12-01');
        await endPay(own, wrong.id, '2026-12-31');
        await start(own, '2027-01', ENDED);
        await flags.setEnabled(own.companyId, 'hr-payroll', false);
        await endPay(own, wrong.id, '2026-11-30');
        expect(await payOf(own, special.id)).toEqual(['2000 per month from 2026-01-01']);
        await setPay(own, special.id, 2_200, '2026-12-01');
        expect(await payOf(own, special.id)).toEqual(['2000 per month from 2026-01-01 to 2026-11-30', '2200 per month from 2026-12-01']);
      });

      it('a deduction is per month for everybody and wages are as the person is paid, and while the new payroll is switched off nobody types a deduction for pay per hour', async () => {
        const own = await company();
        const { basic } = await ready(own);
        const union = await addPart(own, 'Union fee', UNION);
        await prisma.employee.update({ where: { id: own.employeeId }, data: { payType: 'HOURLY' } });
        await start(own, '2027-01');
        await setPay(own, basic.id, 120, '2027-01-01');
        expect(await payOf(own, basic.id)).toEqual(['120 per hour from 2027-01-01']);
        await setPay(own, union.id, 100, '2027-01-01');
        expect(await payOf(own, union.id)).toEqual(['100 per month from 2027-01-01']);
        await flags.setEnabled(own.companyId, 'hr-payroll', false);
        await expect(setPay(own, union.id, 200, '2027-01-01')).rejects.toMatchObject({
          status: 409, response: { code: 'PAYROLL_PAUSED', message: 'Deductions are per month since the new payroll was started, and it is switched off at the moment.' },
        });
        expect(await payOf(own, union.id)).toEqual(['100 per month from 2027-01-01']);
        await setPay(own, basic.id, 130, '2027-02-01');
        const bala = await hire(own.companyId, { name: 'Bala' });
        await setPay(own, union.id, 100, '2027-01-01', bala);
        expect(await payOf(own, union.id, bala)).toEqual(['100 per month from 2027-01-01']);
      });

      it('a part is called an old deduction only when nobody has it from its month on, and then it ends for good', async () => {
        const { own } = await paid();
        const loan = await addPart(own, 'Loan', { type: 'DEDUCTION', kind: 'WELFARE_LOAN' });
        await setPay(own, loan.id, 500, '2026-01-01');
        const wrong = await setPay(own, loan.id, 700, '2026-12-01');
        const bala = await hire(own.companyId, { name: 'Bala' });
        await setPay(own, loan.id, 300, '2026-01-01', bala);
        await prisma.employee.update({ where: { id: bala }, data: { exitDate: parseDay('2026-12-20') } });
        await start(own, '2027-01', ENDED);
        const old = () => as(own, () => payroll.updateComponent(own.hr, loan.id, { kind: 'OLD_STATUTORY' }));
        await expect(old()).rejects.toMatchObject({
          status: 409, response: { code: 'OLD_PART', message: 'Somebody still has "Loan" from January 2027 on. End it on 31 December 2026 first, or choose another kind.' },
        });
        await endPay(own, wrong.id, '2026-12-31');
        expect(await old()).toMatchObject({ kind: 'OLD_STATUTORY', wageGroup: null });
        await endPay(own, wrong.id, '2026-11-30');
        expect(await payOf(own, loan.id)).toEqual(['500 per month from 2026-01-01 to 2026-12-31']);

        // Bala has left, so he stops nothing. His line ends as at the start: the history has it, the Owner is told, and it can come back.
        expect(await payOf(own, loan.id, bala)).toEqual(['300 per month from 2026-01-01 to 2026-12-31']);
        expect((await story(own)).filter((line) => line.includes('300.00') && line.startsWith('PAY_ENDED')))
          .toEqual([`PAY_ENDED: component - > ${loan.code}, amount 300.00 > -, effectiveFrom 2026-01-01 > -, effectiveTo - > 2026-12-31 ${why}`]);
        expect(await prisma.hrOwnerAlert.count({ where: { companyId: own.companyId, history: { employeeId: bala, action: 'PAY_ENDED', actorId: own.hr.id } } })).toBe(1);
        await takeBack(own, true);
        expect(await payOf(own, loan.id, bala)).toEqual(['300 per month from 2026-01-01']);
        expect(await payOf(own, loan.id)).toEqual(['500 per month from 2026-01-01']);
      });

      it('and by the Owner alone while it is in hidden pay, or in the pay of whoever asks', async () => {
        const { own } = await paid();
        const director = await hire(own.companyId, { name: 'Director', payHiddenAt: new Date() });
        const meena = await hire(own.companyId, { name: 'Meena', userId: own.hr.id });
        const old = (id: string, user: RequestUser) => as(own, () => payroll.updateComponent(user, id, { kind: 'OLD_STATUTORY' }));
        const LOAN = { type: 'DEDUCTION', kind: 'WELFARE_LOAN' } as const;
        const [loan, advance] = [await addPart(own, 'Loan', LOAN), await addPart(own, 'Advance', LOAN)];
        await setPay(own, loan.id, 500, '2026-01-01', director);
        await setPay(own, advance.id, 400, '2026-01-01', meena);
        await start(own, '2027-01', ENDED);
        for (const exitDate of [null, parseDay('2026-12-15')]) {
          await prisma.employee.updateMany({ where: { id: { in: [director, meena] } }, data: { exitDate } });
          await expect(old(loan.id, own.hr)).rejects.toMatchObject({
            status: 403, response: { code: 'PAY_HIDDEN', message: '"Loan" is in the pay of somebody whose pay only the Owner sees. Only the Owner can make it an old deduction.' },
          });
          expect(await refusal(old(advance.id, own.hr))).toBe('403 OWN_RECORD');
        }
        expect(await payOf(own, loan.id, director)).toEqual(['500 per month from 2026-01-01']);
        for (const { id } of [loan, advance]) expect(await old(id, own.owner)).toMatchObject({ kind: 'OLD_STATUTORY' });
        expect(await payOf(own, loan.id, director)).toEqual(['500 per month from 2026-01-01 to 2026-12-31']);
      });
    });

    describe('is taken back', () => {
      it('with the old deductions the next month is as before, and without them it has none', async () => {
        for (const [bringBack, net] of [[true, '16200.00'], [false, '18000.00']] as const) {
          const { own, pf } = await paid();
          await start(own, '2027-01', ENDED);
          expect(await takeBack(own, bringBack)).toMatchObject({ version: 3, firstMonth: null, month: '2027-01', endedPeople: null });
          const { id } = await openRun(own, '2027-01');
          expect([bringBack, await build(own, id)]).toEqual([bringBack, net]);
          expect(await payOf(own, pf)).toEqual([`1800 per month from 2026-01-01${bringBack ? '' : ' to 2026-12-31'}`]);
          expect((await story(own)).slice(4).sort()).toEqual([
            'PAYROLL_START_TAKEN_BACK: firstMonth 2027-01 > -', ...(bringBack ? [`PAY_SET: component - > PF, amount - > 1800.00, payType - > MONTHLY, effectiveFrom - > 2027-01-01 ${back}`] : []),
          ]);
          // It can start again, with another month.
          expect(await start(own, '2027-02', { ...ENDED, deleteDrafts: true })).toMatchObject({ firstMonth: '2027-02', endedPeople: bringBack ? 1 : 0 });
        }
      });

      // Once also after the day of the planned rise: the order in which the lines come back decides then.
      for (const today of ['2026-12-29', '2027-03-10']) it(`with every last day, planned rise and correction, on ${today}`, async () => {
        const { own, pf } = await paid();
        const advance = await addPart(own, 'Advance', { type: 'DEDUCTION', kind: 'OLD_STATUTORY' });
        const { id } = await setPay(own, advance.id, 1_000, '2026-11-01');
        await endPay(own, id, '2027-03-31');
        await setPay(own, pf, 2_100, '2027-03-01');
        const bala = await hire(own.companyId, { name: 'Bala', shopId: own.shopId });
        await setPay(own, pf, 1_500, '2026-01-01', bala);
        await start(own, '2027-01', ENDED);
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-12-31']);
        expect(await story(own)).toContain(`PAY_TAKEN_OUT: component - > PF, amount 2100.00 > -, effectiveFrom 2027-03-01 > - ${why}`);
        // The PF of Bala for December was wrong.
        await setPay(own, pf, 1_600, '2026-12-01', bala);
        expect(await setupOf(own)).toMatchObject({ endedPeople: 2 });

        at(today);
        await takeBack(own, true);
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2027-02-28', '2100 per month from 2027-03-01']);
        expect(await payOf(own, advance.id)).toEqual(['1000 per month from 2026-11-01 to 2027-03-31']);
        expect(await payOf(own, pf, bala)).toEqual(['1500 per month from 2026-01-01 to 2026-11-30', '1600 per month from 2026-12-01']);
        expect((await story(own)).filter((line) => line.includes('Advance') || line.includes(advance.code)).at(-1))
          .toBe(`PAY_SET: component - > ${advance.code}, amount - > 1000.00, payType - > MONTHLY, effectiveFrom - > 2027-01-01, effectiveTo - > 2027-03-31 ${back}`);
      });

      it('without what HR has ended or decided otherwise since, and with a part whose kind was put right', async () => {
        const { own, pf, line } = await paid();
        const oldPart = (name: string) => addPart(own, name, { type: 'DEDUCTION', kind: 'OLD_STATUTORY' });
        const [loan, advance, fee] = [await oldPart('Loan'), await oldPart('Advance'), await oldPart('Society')];
        await setPay(own, loan.id, 500, '2026-01-01');
        const { id: paidOff } = await setPay(own, advance.id, 1_000, '2026-11-01');
        await start(own, '2027-01', ENDED);
        await endPay(own, line, '2026-12-15');
        // The same day as the start chose, and now it is what HR wants.
        await endPay(own, paidOff, '2026-12-31');
        await as(own, (owner) => payroll.updateComponent(owner, loan.id, { kind: 'WELFARE_LOAN' }));
        await setPay(own, loan.id, 700, '2027-01-01');
        expect(await setupOf(own)).toMatchObject({ endedPeople: 0 });
        const bala = await hire(own.companyId, { name: 'Bala' });
        await setPay(own, fee.id, 400, '2026-12-01', bala);
        await as(own, (owner) => payroll.updateComponent(owner, fee.id, { kind: 'COOPERATIVE' }));
        expect(await setupOf(own)).toMatchObject({ endedPeople: 1 });

        const before = (await story(own)).length;
        expect(await takeBack(own, true)).toMatchObject({ firstMonth: null });
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-12-15']);
        expect(await payOf(own, advance.id)).toEqual(['1000 per month from 2026-11-01 to 2026-12-31']);
        expect(await payOf(own, loan.id)).toEqual(['500 per month from 2026-01-01 to 2026-12-31', '700 per month from 2027-01-01']);
        expect(await payOf(own, fee.id, bala)).toEqual(['400 per month from 2026-12-01']);
        expect((await story(own)).slice(before).sort()).toEqual([
          'PAYROLL_START_TAKEN_BACK: firstMonth 2027-01 > -', `PAY_SET: component - > ${fee.code}, amount - > 400.00, payType - > MONTHLY, effectiveFrom - > 2027-01-01 ${back}`,
        ]);
      });

      it('each as the one line that it was, so what HR changes before or after goes on as without a start', async () => {
        const { own, pf } = await paid();
        await start(own, '2027-04', ENDED);
        await takeBack(own, true);
        await setPay(own, pf, 2_100, '2027-02-01');
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2027-01-31', '2100 per month from 2027-02-01']);
        // Started a second time, and corrected while it is in force.
        await start(own, '2027-01', ENDED);
        await setPay(own, pf, 1_600, '2026-12-01');
        await takeBack(own, true);
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-11-30', '1600 per month from 2026-12-01 to 2027-01-31', '2100 per month from 2027-02-01']);
        // The raise of February has begun, so an amount for January that is typed now takes its place.
        at('2027-02-05');
        await start(own, '2027-02', ENDED);
        await setPay(own, pf, 1_950, '2027-01-01');
        await takeBack(own, true);
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-11-30', '1600 per month from 2026-12-01 to 2026-12-31', '1950 per month from 2027-01-01']);
      });

      it('a corrected one with the last day that somebody had typed for the line before it', async () => {
        const { own } = await paid();
        /** An advance of 1,000 with a last day typed before or after the start, corrected to 1,200 for December. */
        const cases: { before?: string; after?: string; ends: string }[] = [
          { before: '2026-12-31', ends: '2026-12-31' }, { before: '2027-03-31', ends: '2027-03-31' }, { after: '2026-12-31', ends: '2026-12-31' }, { after: '2026-12-20', ends: '2026-12-31' },
        ];
        const advances: { id: string; lineId: string }[] = [];
        for (const { before } of cases) {
          const { id } = await addPart(own, 'Advance', { type: 'DEDUCTION', kind: 'OLD_STATUTORY' });
          const { id: lineId } = await setPay(own, id, 1_000, '2026-11-01');
          if (before) await endPay(own, lineId, before);
          advances.push({ id, lineId });
        }
        await start(own, '2027-01', ENDED);
        for (const [n, { after }] of cases.entries()) {
          if (after) await endPay(own, advances[n].lineId, after);
          await setPay(own, advances[n].id, 1_200, '2026-12-01');
        }
        await takeBack(own, true);
        for (const [n, { ends }] of cases.entries()) {
          expect([cases[n], await payOf(own, advances[n].id)]).toEqual([cases[n], ['1000 per month from 2026-11-01 to 2026-11-30', `1200 per month from 2026-12-01 to ${ends}`]]);
        }
      });

      it('and a part that was switched off since stops only the bringing back', async () => {
        const { own, pf } = await paid();
        await start(own, '2027-01', ENDED);
        at('2027-01-05');
        await as(own, (owner) => payroll.updateComponent(owner, pf, { isActive: false }));
        await expect(takeBack(own, true)).rejects.toMatchObject({
          status: 409, response: { code: 'PART_SWITCHED_OFF', message: 'PF is switched off. Switch it on first, or take the start back without the old deductions.' },
        });
        expect(await setupOf(own)).toMatchObject({ firstMonth: '2027-01', endedPeople: 1 });
        expect(await takeBack(own, false)).toMatchObject({ firstMonth: null });
      });

      it('and a line that no longer counts stays ended when its part was switched off since', async () => {
        const { own, pf } = await paid();
        const { id } = await setPay(own, pf, 2_000, '2026-12-01');
        await endPay(own, id, '2026-12-31');
        await start(own, '2027-01');
        at('2027-01-05');
        await as(own, (owner) => payroll.updateComponent(owner, pf, { isActive: false }));
        await takeBack(own, true);
        await endPay(own, id, '2026-11-30');
        expect(await payOf(own, pf)).toEqual(['1800 per month from 2026-01-01 to 2026-12-31']);
      });

      it('with the drafts of the new payroll, until one of its runs is past the draft', async () => {
        const own = await company();
        await ready(own);
        // One of the older payroll that is paid stops nothing.
        const { id: november } = await openRun(own, '2026-11');
        await prisma.payrollRun.update({ where: { id: november }, data: { status: 'PAID' } });
        await start(own, '2027-01');
        const run = { companyId: own.companyId, periodYear: 2027, method: 'FULL' } as const;
        await prisma.payrollRun.create({ data: { ...run, periodMonth: 1 } });
        const { id } = await prisma.payrollRun.create({ data: { ...run, periodMonth: 2, status: 'REVIEW' } });
        await expect(takeBack(own, true)).rejects.toMatchObject({ status: 409, response: { code: 'RUN_NOT_DRAFT', message: 'The run for February 2027 is no longer a draft, so the start stays. Send it back to draft first.' } });
        await prisma.payrollRun.update({ where: { id }, data: { status: 'DRAFT' } });
        await openRun(own, '2026-12');
        await takeBack(own, true);
        expect(await prisma.payrollRun.findMany({ where: { companyId: own.companyId }, select: { periodMonth: true, method: true }, orderBy: { periodMonth: 'asc' } })).toEqual([{ periodMonth: 11, method: 'SIMPLE' }, { periodMonth: 12, method: 'SIMPLE' }]);
        expect((await story(own, 'run')).sort()).toEqual(['RUN_DELETED: period - > 2027-01', 'RUN_DELETED: period - > 2027-02']);
      });
    });
  });

  it('the law for pay is stored exactly as it is written here', async () => {
    const byKey = (rows: { key: string }[]) => [...rows].sort((a, b) => a.key.localeCompare(b.key));
    const stored = await prisma.hrLawValue.findMany({ where: { key: { in: PAY_LAW.map(({ key }) => key) } }, omit: { id: true } });
    expect(byKey(stored)).toEqual(byKey(PAY_LAW));
  });
});

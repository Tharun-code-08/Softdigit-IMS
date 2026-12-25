import { randomUUID } from 'crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BillingCycle, Prisma, type SalaryPartKind, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { PAY_LAW } from '../src/modules/hr-settings/law-rows.testing';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PART_KINDS } from '../src/modules/payroll/setup/pay-parts';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATION = join(__dirname, '../prisma/migrations/20270724000000_hr_pay_setup/migration.sql');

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

/** What a company enters for the new payroll, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Pay setup (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Company = { companyId: string; shopId: string; employeeId: string };

  async function company(): Promise<Company> {
    const n = ++seq;
    const { id: companyId } = await prisma.company.create({ data: { companyCode: `PS${tag}${n}`, companyName: `Pay ${tag} ${n}`, subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY } });
    companies.push(companyId);
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `PS-${tag}-${n}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ps-${tag.toLowerCase()}-${n}@e2e.local` } });
    return { companyId, shopId, employeeId: await hire(companyId) };
  }
  const hire = async (companyId: string) => (await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } })).id;
  /** Runs a call as over HTTP: inside the company, never above it. */
  const as = <T>({ companyId }: Company, fn: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await fn());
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
      for (const type of ['LEAVER', 'LEAVER', 'EXTRA', 'EXTRA'] as const) await run({ method: 'FULL', type });
      await run({ periodMonth: 12 });
    });

    it('a run made the old way has nothing of the new one', async () => {
      const { companyId } = await company();
      const newer: Partial<Prisma.PayrollRunUncheckedCreateInput>[] = [{ type: 'LEAVER' }, { type: 'EXTRA' }, { ownerOnly: true }, { rules: {} }, { wageMethod: 'CASH' }, { pfAdmin: 500 }, { entryNo: 1 }];
      for (const more of newer) {
        const run = { companyId, periodYear: 2026, periodMonth: 11, ...more };
        expect([more, await refusedBy(prisma.payrollRun.create({ data: run }))]).toEqual([more, 'payroll_runs_simple_check']);
        await prisma.payrollRun.create({ data: { ...run, method: 'FULL' } });
        await prisma.payrollRun.deleteMany({ where: { companyId } });
      }
    });

    it('the migration keeps every amount of the runs that exist, and gives each payslip the month of its run', async () => {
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
        const after = before.map(({ run, payslip }) => ({ run: { ...run, ...startValues }, payslip: { ...payslip, for_year: run.period_year, for_month: run.period_month } }));
        for (let time = 0; time < 2; time += 1) {
          // As at a release, where nothing but the migration itself opens the rows.
          await access('');
          await script(readFileSync(MIGRATION, 'utf8'));
          await access('true');
          expect(await stored()).toEqual(after);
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

  it('the law for pay is stored exactly as it is written here', async () => {
    const byKey = (rows: { key: string }[]) => [...rows].sort((a, b) => a.key.localeCompare(b.key));
    const stored = await prisma.hrLawValue.findMany({ where: { key: { in: PAY_LAW.map(({ key }) => key) } }, omit: { id: true } });
    expect(byKey(stored)).toEqual(byKey(PAY_LAW));
  });
});

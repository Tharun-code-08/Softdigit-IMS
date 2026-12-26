import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import type { UpdateSalaryComponentDto } from '../src/modules/payroll/dto/update-salary-component.dto';
import type { fullRun } from '../src/modules/payroll/month/full-run';
import type { NewPayInputDto } from '../src/modules/payroll/month/pay-inputs.dto';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { monthStart } from '../src/modules/payroll/pay-months';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { CoversService } from '../src/modules/payroll/statutory/covers.service';
import type { AcceptCoversDto, CoversDto, CoversQuery, SetTaxDto } from '../src/modules/payroll/statutory/employee-pay.dto';
import { EmployeePayService } from '../src/modules/payroll/statutory/employee-pay.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, setCovers, startedFrom } from './helpers/pay-ready';

const MIGRATIONS = ['20270724060000_hr_tax_kinds', '20270724061000_hr_taxes', '20270724062000_hr_part_tax_marks', '20270724063000_hr_payslip_line_tax_marks', '20270724064000_hr_payslip_taxes'];

/** Professional tax and the welfare fund on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('professional tax and the welfare fund (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let inputs: PayInputsService;
  let pay: EmployeePayService;
  let covers: CoversService;
  let history: HrHistoryService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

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

  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);

  describe('what the database keeps', () => {
    type Choice = Partial<Prisma.HrPtChoiceUncheckedCreateInput>;
    type Line = Partial<Prisma.PayslipLineUncheckedCreateInput>;
    type Part = Partial<Prisma.SalaryComponentUncheckedCreateInput>;

    /** With one person and a payslip of January 2027, and what makes a row of each table. */
    async function company() {
      const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
      const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `TX${tag}${++seq}`, companyName: `Taxes ${tag} ${seq}` } });
      companies.push(companyId);
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
      const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL' } });
      const { id: payslipId } = await prisma.payslip.create({ data: { runId, companyId, employeeId, forYear: 2027, forMonth: 1 } });
      const chosen = { companyId, employeeId, halfYear: parseDay('2026-10-01'), enteredById: randomUUID(), enteredAt: new Date() };
      return {
        companyId, employeeId, payslipId,
        choice: async (more: Choice) => {
          await prisma.hrPtChoice.deleteMany({ where: { employeeId } });
          return prisma.hrPtChoice.create({ data: { ...chosen, ...more } });
        },
        line: (more: Line) => prisma.payslipLine.create({ data: { payslipId, name: 'Line', type: 'EARNING', amount: 100, ...more } }),
        part: (more: Part) => prisma.salaryComponent.create({ data: { companyId, code: `P${++seq}`, name: 'Part', ...more } }),
        statutory: async (more: Partial<Prisma.PayslipStatutoryUncheckedCreateInput>) => {
          await prisma.payslipStatutory.deleteMany({ where: { payslipId } });
          return prisma.payslipStatutory.create({ data: { payslipId, companyId, month: parseDay('2027-01-01'), wages: 18_000, law: {}, ...more } });
        },
      };
    }

    it('a choice is for a half-year, and says an amount, a later month or both', async () => {
      const { choice } = await company();
      const february = parseDay('2027-02-01');
      const bad: [string, string, Choice][] = [
        ['from January on', 'half_year', { amount: 0, halfYear: parseDay('2027-01-01') }], ['from the 2nd on', 'half_year', { amount: 0, halfYear: parseDay('2026-10-02') }],
        ['less than nothing', 'amount', { amount: -1 }], ['proposed less than nothing', 'amount', { amount: 0, proposed: -1 }], ['proposed without an amount', 'proposed', { proposed: 930, notBefore: february }],
        ['a month from the 2nd on', 'not_before', { notBefore: parseDay('2027-02-02') }], ['a month that is not later', 'not_before', { notBefore: parseDay('2026-10-01') }], ['nothing', 'some', {}],
      ];
      for (const [what, rule, more] of bad) expect([what, await refusedBy(choice(more))]).toEqual([what, `hr_pt_choices_${rule}_check`]);
      const good: Choice[] = [{ amount: 0 }, { amount: 930, proposed: 930 }, { notBefore: february }, { amount: 425, notBefore: february, halfYear: parseDay('2026-04-01') }];
      for (const more of good) expect([more, await refusedBy(choice(more))]).toEqual([more, 'written']);
    });

    it('one choice counts for a person and half-year, and all of them go with the company', async () => {
      const { companyId, employeeId, choice } = await company();
      await choice({ amount: 0 });
      const again = { companyId, employeeId, halfYear: parseDay('2026-10-01'), amount: 135, enteredById: randomUUID(), enteredAt: new Date() };
      await expect(prisma.hrPtChoice.create({ data: again })).rejects.toMatchObject({ code: 'P2002' });
      await prisma.payrollRun.deleteMany({ where: { companyId } });
      await deleteTestCompanies(prisma, [companyId]);
      expect(await prisma.hrPtChoice.count({ where: { companyId } })).toBe(0);
    });

    it('only an earning with a kind has marks, on a part and on a line', async () => {
      const { part, line } = await company();
      const [ofPart, ofLine] = ['salary_components_tax_marks_check', 'payslip_lines_tax_marks_check'];
      for (const mark of [{ countsForPt: false }, { taxable: true }]) {
        expect(await refusedBy(part({ ...mark }))).toBe(ofPart);
        expect(await refusedBy(part({ ...mark, type: 'DEDUCTION', kind: 'DAMAGE' }))).toBe(ofPart);
        expect(await refusedBy(part({ ...mark, kind: 'BASIC', wageGroup: 'FULL' }))).toBe('written');
        expect(await refusedBy(line({ ...mark }))).toBe(ofLine);
        expect(await refusedBy(line({ ...mark, type: 'DEDUCTION', kind: 'PROFESSIONAL_TAX', source: 'RULE' }))).toBe(ofLine);
        expect(await refusedBy(line({ ...mark, kind: 'BASIC', source: 'PAY' }))).toBe('written');
      }
      expect(await refusedBy(line({ type: 'DEDUCTION', kind: 'WELFARE_FUND', source: 'RULE' }))).toBe('written');
    });

    it('a payslip takes nothing below 0, and nothing where nobody says so', async () => {
      const { statutory } = await company();
      for (const column of ['professionalTax', 'professionalTaxBefore', 'welfareEmployee', 'welfareEmployer']) {
        expect([column, await refusedBy(statutory({ [column]: -0.01 }))]).toEqual([column, 'payslip_statutory_taxes_check']);
      }
      const { professionalTax, professionalTaxBefore, welfareEmployee, welfareEmployer } = await statutory({});
      expect([professionalTax, professionalTaxBefore, welfareEmployee, welfareEmployer].map(Number)).toEqual([0, 0, 0, 0]);
    });

    it('running the migrations again changes nothing', async () => {
      const { companyId, choice, line, part, statutory } = await company();
      await choice({ amount: 930, proposed: 930 });
      await line({ kind: 'BASIC', source: 'PAY', countsForPt: true, taxable: true });
      await part({ kind: 'BONUS', wageGroup: 'ALLOWANCE', countsForPt: true });
      await statutory({ professionalTax: 930 });
      const rows = async () => ({
        choices: await prisma.hrPtChoice.findMany({ where: { companyId } }), lines: await prisma.payslipLine.findMany({ where: { payslip: { companyId } } }),
        parts: await prisma.salaryComponent.findMany({ where: { companyId } }), statutory: await prisma.payslipStatutory.findMany({ where: { companyId } }),
      });
      const before = await rows();
      for (const name of MIGRATIONS) {
        const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
        await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
      }
      expect(await rows()).toEqual(before);
    });
  });

  describe('with the new payroll', () => {
    type Own = { companyId: string; shopId: string; chennai: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; admin: RequestUser; basic: string };
    type FullRun = Awaited<ReturnType<typeof fullRun>>;
    const [DECEMBER, JANUARY, FEBRUARY] = ['2026-12', '2027-01', '2027-02'];
    const OCTOBER_1 = '2026-10-01';
    const at = (day: string) =>
      // Only the clock: the database driver needs its timers.
      jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
    beforeEach(() => { at('2027-01-28'); });
    afterEach(() => { jest.useRealTimers(); });

    async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
      const { id, email } = await prisma.user.create({ data: { name, email: `tx-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
      await prisma.companyMembership.create({ data: { userId: id, companyId, roleId } });
      return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: ['employee:read', 'employee:write', 'payroll:read', 'payroll:manage'], ...marks };
    }
    const shopOf = async (companyId: string, shopName: string) =>
      (await prisma.shop.create({ data: { companyId, shopNumber: `TX-${tag}-${++seq}`, shopName, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `tx-${tag.toLowerCase()}-${seq}@e2e.local` } })).id;
    /** With a shop in Madurai and one in Chennai, and a new payroll that makes the runs from a month on. */
    async function payCompany(firstMonth: string | null = JANUARY): Promise<Own> {
      const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
      const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `TX${tag}${++seq}`, companyName: `Taxes ${tag} ${seq}` } });
      companies.push(companyId);
      const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
      const READS = { permissions: ['employee:read', 'payroll:read'] };
      const [accountant, admin] = [await login(companyId, 'Kavin', RoleName.ACCOUNTANT, READS), await login(companyId, 'Arun', RoleName.ADMIN, READS)];
      const [shopId, chennai] = [await shopOf(companyId, 'Main'), await shopOf(companyId, 'T. Nagar')];
      const { basic } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place: 'TOWN' });
      const rate = { companyId, validFrom: parseDay(OCTOBER_1), amounts: [0, 180, 425, 930, 1025, 1250], document: 'Notice', documentDate: parseDay(OCTOBER_1), confirmedById: owner.id, confirmedAt: new Date() };
      const place = await prisma.hrLocalBody.create({ data: { companyId, name: 'Chennai', kind: 'CHENNAI' } });
      await prisma.hrLocalBodyRate.create({ data: { ...rate, localBodyId: place.id } });
      await prisma.hrShopRules.create({ data: { companyId, shopId: chennai, state: 'TN', localBodyId: place.id } });
      if (firstMonth) await startedFrom(prisma, companyId, firstMonth);
      return { companyId, shopId, chennai, owner, hr, accountant, admin, basic: basic.id };
    }
    /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of what is stored. */
    const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
      jest.setSystemTime(Date.now() + 1);
      return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
    };
    type More = Partial<Prisma.EmployeeUncheckedCreateInput> & { totals?: Partial<Prisma.HrOpeningTotalsUncheckedCreateInput> | null; first?: string };
    /** Somebody in PF and ESI, with basic pay and opening totals, who was paid as much in every month of the year before. */
    async function paid({ companyId, shopId, owner, basic }: Own, name: string, amount: number, { totals = {}, first = JANUARY, ...more }: More = {}): Promise<string> {
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } });
      const from = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId: basic, amount, payType: 'MONTHLY', typedOn: from, effectiveFrom: from } });
      await setCovers(prisma, { companyId, userId: owner.id, employeeId }, '2026-10', { pf: 'PF_AND_PENSION', esi: 'IN' });
      const before = { firstMonth: monthStart(first), pay: amount * 9, payWithoutBonus: amount * 9, incomeTax: 0, lastYearPay: amount * 12, version: 1, changedById: owner.id, changedAt: new Date() };
      if (totals) await prisma.hrOpeningTotals.create({ data: { ...before, ...totals, companyId, employeeId } });
      return employeeId;
    }
    const type = (of: Own, employeeId: string, kind: 'UNPAID_DAYS' | 'DEDUCTION', value: string, month = JANUARY, componentId: string | null = null) =>
      as(of, () => inputs.add(of.owner, { employeeId, month, kind, key: randomUUID(), reason: 'As told', ...(kind === 'UNPAID_DAYS' ? { number: value, replaces: null } : { amount: value, componentId }) } as NewPayInputDto));
    const calculate = (of: Own, runId: string) => as(of, () => payroll.generate(of.owner, runId));
    const runOf = async (of: Own, month = JANUARY) => {
      const { id } = await as(of, () => payroll.createRun(of.owner, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }));
      await calculate(of, id);
      return id;
    };
    const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
    /** "Asha: 9000.00, Professional tax 1250.00" for each payslip, with the lines of the taxes. */
    const taxesOf = ({ payslips }: FullRun) => payslips.map(({ employee, net, lines }) => [`${employee.name}: ${net}`, ...lines.filter(({ kind }) => kind === 'PROFESSIONAL_TAX' || kind === 'WELFARE_FUND').map(({ name, amount }) => `${name} ${amount}`)].join(', ')).sort();
    const setStatus = (id: string, status: 'DRAFT' | 'REVIEW') => prisma.payrollRun.update({ where: { id }, data: { status } });
    const page = (of: Own, employeeId: string, user = of.owner, month?: string) => as(of, () => pay.of(user, employeeId, month));
    const decide = async (of: Own, employeeId: string, sent: Partial<SetTaxDto>, user = of.owner) => {
      const { version } = await page(of, employeeId);
      return as(of, () => pay.setTax(user, employeeId, { halfYear: OCTOBER_1, amount: null, notBefore: null, reason: 'As told', version, ...sent }));
    };
    const list = (of: Own, query: CoversQuery = {}, user = of.owner) => as(of, () => covers.list(user, query));
    /** The proposals of a list, as its button sends them. */
    const proposed = ({ people, month }: CoversDto): AcceptCoversDto['people'] => people.map(({ employee, version, tax }) => ({ employeeId: employee.id, version, pf: null, esi: null, tax: tax && tax.amount !== null ? { halfYear: tax.halfYear, amount: tax.amount, month } : null }));
    const accept = (of: Own, people: AcceptCoversDto['people'], user = of.owner) => as(of, () => covers.accept(user, { people }));
    const amountsAre = (of: Own, place: string, amounts: number[]) => prisma.hrLocalBodyRate.updateMany({ where: { companyId: of.companyId, localBody: { name: place } }, data: { amounts } });
    const story = async (of: Own, user = of.owner) => (await as(of, () => history.list(user, { kind: 'pay', take: 100 }))).data.reverse().filter(({ action }) => action === 'PAY_TAX_SET')
      .map(({ changes, reason }) => `${changes.map(({ field, from, to }) => `${field} ${from ?? '-'} > ${to ?? '-'}`).join(', ')}${reason ? ` (${reason})` : ''}`);
    /** Status with the code or the named field of a refusal, or 'done'. */
    const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
      if (!error.getStatus) throw error;
      const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
      return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
    });

    it('January of five people to the paisa: a town, Chennai once HR has confirmed it, a joiner, and somebody without pay', async () => {
      const own = await payCompany();
      const { id: damage } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'DMG', name: 'Damage', type: 'DEDUCTION', kind: 'DAMAGE' } });
      const asha = await paid(own, 'Asha', 18_000);
      await paid(own, 'Bala', 9_500);
      const chitra = await paid(own, 'Chitra', 9_500, { shopId: own.chennai });
      const devi = await paid(own, 'Devi', 18_000, { joiningDate: parseDay('2026-11-18') });
      const esha = await paid(own, 'Esha', 18_000);
      await type(own, asha, 'DEDUCTION', '6000', JANUARY, damage);
      await type(own, esha, 'UNPAID_DAYS', '31');
      const january = await runOf(own);
      expect((await read(own, january)).notCalculated.map(({ name, reason, text }) => [name, reason, text])).toEqual([
        ['Chitra', 'PT_NOT_DECIDED', 'Nobody has confirmed the professional tax for October 2026 to March 2027 yet.'], ['Devi', 'PT_NOT_DECIDED', 'Nobody has chosen the professional tax for October 2026 to March 2027 yet.'],
      ]);
      const open = await list(own, { show: 'open' }, own.hr);
      expect(open.people.map(({ employee, tax }) => [employee.name, tax?.halfYear, tax?.amount])).toEqual([['Chitra', OCTOBER_1, 930], ['Devi', OCTOBER_1, null]]);
      expect(await accept(own, proposed(open).filter(({ employeeId }) => employeeId === chitra), own.hr)).toEqual({ saved: 1, left: [] });
      expect(await refusal(decide(own, devi, { amount: 0, reason: null }))).toBe('400 reason');
      await decide(own, devi, { amount: 0, reason: 'Paid by the shop before' }, own.hr);
      expect(await story(own)).toEqual(['halfYear - > 2026-10-01, professionalTax - > 930', 'halfYear - > 2026-10-01, professionalTax - > 0 (Paid by the shop before)']);

      await calculate(own, january);
      const run = await read(own, january);
      expect(taxesOf(run)).toEqual(['Asha: 9000.00, Professional tax 1250.00', 'Bala: 7598.00, Professional tax 690.00', 'Chitra: 7358.00, Professional tax 930.00', 'Devi: 15705.00', 'Esha: 0.00']);
      expect(run).toMatchObject({ grossTotal: '55000.00', deductionsTotal: '15339.00', netTotal: '39661.00', notCalculated: [], outOfDate: false, employer: { welfareFund: '0.00', pfAdmin: '500.00', total: '9164.00' } });
      expect((await prisma.payslipStatutory.findFirstOrThrow({ where: { payslip: { runId: january, employeeId: chitra } } })).professionalTax.toNumber()).toBe(930);
      expect(await prisma.payslipLine.findMany({ where: { payslip: { runId: january, employeeId: asha } }, select: { countsForPt: true, taxable: true }, orderBy: { type: 'asc' } }))
        .toEqual([{ countsForPt: true, taxable: true }, ...Array(4).fill({ countsForPt: null, taxable: null })]);

      // Whoever had no pay pays with the next one.
      await setStatus(january, 'REVIEW');
      expect(taxesOf(await read(own, await runOf(own, FEBRUARY))).filter((line) => line.includes('tax'))).toEqual(['Esha: 14455.00, Professional tax 1250.00']);
    });

    it('two drafts both take the tax, and the second is out of date once the first is finished', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const [january, february] = [await runOf(own), await runOf(own, FEBRUARY)];
      const taken = 'Asha: 14455.00, Professional tax 1250.00';
      expect([taxesOf(await read(own, january)), taxesOf(await read(own, february))]).toEqual([[taken], [taken]]);
      await setStatus(january, 'REVIEW');
      expect((await read(own, february)).outOfDate).toBe(true);
      await calculate(own, february);
      expect(taxesOf(await read(own, february))).toEqual(['Asha: 15705.00']);
      // Calculated again for itself, January still takes it.
      await setStatus(january, 'DRAFT');
      expect((await read(own, january)).outOfDate).toBe(false);
    });

    it('other amounts of a place bring the difference in a town, and in Chennai the question again', async () => {
      const own = await payCompany();
      await amountsAre(own, 'Chennai', [0, 180, 425, 830, 1025, 1250]);
      await paid(own, 'Bala', 9_500);
      await paid(own, 'Chitra', 9_500, { shopId: own.chennai });
      const take = async () => accept(own, proposed(await list(own, { show: 'open' })));
      expect(await take()).toEqual({ saved: 1, left: [] });
      await setStatus(await runOf(own), 'REVIEW');
      const february = await runOf(own, FEBRUARY);
      expect(taxesOf(await read(own, february))).toEqual(['Bala: 8288.00', 'Chitra: 8288.00']);

      await amountsAre(own, 'Madurai', [0, 135, 315, 750, 1025, 1250]);
      await amountsAre(own, 'Chennai', [0, 180, 425, 930, 1025, 1250]);
      const stale = await read(own, february);
      expect([stale.outOfDate, stale.notCalculated.map(({ name, reason }) => [name, reason])]).toEqual([true, [['Chitra', 'PT_NOT_DECIDED']]]);
      expect(await take()).toEqual({ saved: 1, left: [] });
      await calculate(own, february);
      expect(taxesOf(await read(own, february))).toEqual(['Bala: 8228.00, Professional tax 60.00', 'Chitra: 8188.00, Professional tax 100.00']);
    });

    it('in December five people pay the welfare fund, and the company its share', async () => {
      const own = await payCompany(DECEMBER);
      for (const name of ['Asha', 'Bala', 'Chitra', 'Devi']) await paid(own, name, 18_000, { first: DECEMBER });
      const run = await runOf(own, DECEMBER);
      expect((await read(own, run)).employer).toMatchObject({ welfareFund: '0.00' });
      // The fifth one worked here only in March.
      await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: `E-${++seq}`, name: 'Esha', joiningDate: parseDay('2026-03-01'), exitDate: parseDay('2026-03-31'), status: 'EXITED', isActive: false } });
      expect((await read(own, run)).outOfDate).toBe(true);
      await calculate(own, run);
      const again = await read(own, run);
      expect(taxesOf(again)).toEqual(['Asha', 'Bala', 'Chitra', 'Devi'].map((name) => `${name}: 15685.00, Welfare fund 20.00`));
      expect(again.employer).toMatchObject({ welfareFund: '160.00' });
    });

    it('before a start the page and the list are about the month that somebody looks at', async () => {
      at('2026-12-28');
      const own = await payCompany(null);
      const chitra = await paid(own, 'Chitra', 9_500, { shopId: own.chennai });
      const open = await list(own, { show: 'open', month: JANUARY });
      expect(open.people).toMatchObject([{ tax: { halfYear: OCTOBER_1, amount: 930, why: expect.stringMatching(/^₹57,000 in half of April 2025 to March 2026: ₹930 by the rule of the towns\./) } }]);
      // For another first month nobody has entered what was paid before.
      expect((await list(own, { month: FEBRUARY })).people).toMatchObject([{ tax: { amount: null } }]);
      expect((await page(own, chitra, own.hr, JANUARY)).tax).toEqual({ free: false, halfYears: [{
        halfYear: OCTOBER_1, dueWith: JANUARY, takenWith: JANUARY, link: null, place: 'Chennai', income: 57_000, amount: null, proposal: 930, chosen: false, canTakeBack: false, outdated: null, open: 'CONFIRM', why: expect.any(String), taken: '0.00', laterMonths: ['2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08', '2027-09'], notBefore: null, reason: null, by: null, at: null,
        amounts: [[21_000, 0], [30_000, 180], [45_000, 425], [60_000, 930], [75_000, 1_025], [null, 1_250]].map(([upTo, amount]) => ({ upTo, amount })),
      }] });
      expect(await accept(own, proposed(open))).toEqual({ saved: 1, left: [] });
      expect((await list(own, { month: JANUARY })).open).toBe(0);
    });

    it('somebody who leaves early in a half-year can be decided about in time', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000, { exitDate: parseDay('2027-10-10') });
      at('2027-09-20');
      const OCTOBER_2027 = '2027-10-01';
      expect((await page(own, asha)).tax?.halfYears[0]).toMatchObject({ halfYear: OCTOBER_2027, takenWith: '2027-10', amount: null, open: 'NO_INCOME', why: 'The pay of January 2027 is not finished yet.' });
      expect((await decide(own, asha, { halfYear: OCTOBER_2027, amount: 1_250 })).tax?.halfYears[0]).toMatchObject({ amount: 1_250, open: null, by: 'Suganya', reason: 'As told' });
    });

    it('a choice moves the tax or takes the place of the last one, goes again, and needs the version of the page', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000);
      expect(await refusal(decide(own, asha, { amount: 690 }))).toBe('400 amount');
      expect(await refusal(decide(own, asha, { notBefore: '2027-10' }))).toBe('400 notBefore');
      expect(await refusal(decide(own, asha, { halfYear: '2025-10-01', amount: 0 }))).toBe('400 halfYear');
      const moved = await decide(own, asha, { notBefore: FEBRUARY }, own.hr);
      expect(moved.tax?.halfYears).toMatchObject([{ amount: 1_250, notBefore: FEBRUARY, by: 'Meena', reason: 'As told' }]);
      expect(taxesOf(await read(own, await runOf(own)))).toEqual(['Asha: 15705.00']);
      expect(await refusal(decide(own, asha, { version: moved.version - 1 }))).toBe('409 CHANGED_MEANWHILE');
      // The same again is no change.
      expect((await decide(own, asha, { notBefore: FEBRUARY })).version).toBe(moved.version);
      expect((await decide(own, asha, { reason: null })).tax?.halfYears).toMatchObject([{ notBefore: null, by: null }]);
      expect(await story(own)).toEqual(['halfYear - > 2026-10-01, notBefore - > 2027-02 (As told)', 'halfYear - > 2026-10-01, notBefore 2027-02 > -']);
      await prisma.hrPersonStatutory.update({ where: { employeeId: asha }, data: { ptFreeReason: 'By the rule' } });
      expect(await refusal(decide(own, asha, { amount: 0 }))).toBe('409 TAX_FREE');
      expect((await page(own, asha)).tax).toEqual({ free: true, halfYears: [] });
    });

    it('what a run and the list ask for in April can be decided on the page of the person', async () => {
      const MARCH = '2027-03';
      const own = await payCompany(MARCH);
      const devi = await paid(own, 'Devi', 18_000, { first: MARCH, joiningDate: parseDay('2026-11-18'), totals: { ptSecondHalf: 0 } });
      at('2027-04-05');
      const march = await runOf(own, MARCH);
      expect((await read(own, march)).notCalculated).toMatchObject([{ reason: 'PT_NOT_DECIDED' }]);
      expect((await list(own, { show: 'open' })).people).toMatchObject([{ tax: { halfYear: OCTOBER_1, open: 'JOINED_LATER', amount: null, link: null } }]);
      expect((await page(own, devi)).tax?.halfYears.map(({ halfYear }) => halfYear)).toContain(OCTOBER_1);
      await decide(own, devi, { amount: 690 });
      await calculate(own, march);
      expect(taxesOf(await read(own, march))).toEqual(['Devi: 15015.00, Professional tax 690.00']);
    });

    it('in September 2028 the pay of all the months that count is still known', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000);
      for (const month of [JANUARY, FEBRUARY, '2027-03']) await setStatus(await runOf(own, month), 'REVIEW');
      at('2028-09-05');
      const { tax } = await page(own, asha);
      expect(tax?.halfYears.find(({ halfYear }) => halfYear === '2027-10-01')).toMatchObject({ income: 108_000, amount: 1_250, open: null });
      // The months since are not finished, so only the newer half-year is open.
      expect((await list(own, { show: 'open' })).people).toMatchObject([{ tax: { halfYear: '2028-04-01', open: 'NO_INCOME' } }]);
      expect((await decide(own, asha, { halfYear: '2027-10-01', notBefore: '2028-09' })).tax?.halfYears.find(({ halfYear }) => halfYear === '2027-10-01')).toMatchObject({ notBefore: '2028-09' });
    });

    it('while nobody has said what was taken nothing can be accepted, and the list leads to where it is said', async () => {
      const own = await payCompany(FEBRUARY);
      const chitra = await paid(own, 'Chitra', 9_500, { first: FEBRUARY, shopId: own.chennai });
      expect(await accept(own, proposed(await list(own, { show: 'open' })))).toEqual({ saved: 1, left: [] });
      expect((await list(own, { show: 'open' })).people).toMatchObject([{ tax: { open: 'NOT_SAID', amount: null, link: '/hr/payroll/opening?month=2027-02' } }]);
      expect((await page(own, chitra)).tax?.halfYears[0]).toMatchObject({ amount: 930, open: 'NOT_SAID', taken: null });
    });

    it('a yes to another amount keeps the later month and its reason, and somebody whom the payroll does not pay has nothing to decide', async () => {
      const own = await payCompany();
      const chitra = await paid(own, 'Chitra', 9_500, { shopId: own.chennai });
      await decide(own, chitra, { amount: 930, notBefore: FEBRUARY, reason: 'Little pay' });
      await amountsAre(own, 'Chennai', [0, 180, 425, 1_000, 1_025, 1_250]);
      const open = await list(own, { show: 'open' });
      expect(open.people).toMatchObject([{ tax: { amount: 1_000, notBefore: FEBRUARY } }]);
      expect(await accept(own, proposed(open))).toEqual({ saved: 1, left: [] });
      expect((await page(own, chitra)).tax?.halfYears).toMatchObject([{ amount: 1_000, dueWith: JANUARY, takenWith: FEBRUARY, notBefore: FEBRUARY, reason: 'Little pay', open: null }]);
      await prisma.hrPersonStatutory.update({ where: { employeeId: chitra }, data: { notPaidFrom: monthStart('2026-12'), notPaidReason: 'Partner' } });
      expect((await page(own, chitra)).tax).toEqual({ free: false, halfYears: [] });
    });

    it('a tax that was moved to April is taken there, also when the choice is taken back or confirmed anew in April', async () => {
      const own = await payCompany(FEBRUARY);
      const asha = await paid(own, 'Asha', 18_000, { first: FEBRUARY, totals: { ptSecondHalf: 0 } });
      const chitra = await paid(own, 'Chitra', 9_500, { first: FEBRUARY, shopId: own.chennai, totals: { ptSecondHalf: 0 } });
      await decide(own, asha, { notBefore: '2027-04' });
      await decide(own, chitra, { amount: 930, notBefore: '2027-04' });
      for (const month of [FEBRUARY, '2027-03']) {
        const run = await runOf(own, month);
        expect(taxesOf(await read(own, run))).toEqual(['Asha: 15705.00', 'Chitra: 8288.00']);
        await setStatus(run, 'REVIEW');
      }
      at('2027-04-28');
      await decide(own, asha, { reason: null });
      await amountsAre(own, 'Chennai', [0, 180, 425, 1_000, 1_025, 1_250]);
      expect(await accept(own, proposed(await list(own, { show: 'open' })))).toEqual({ saved: 1, left: [] });
      expect(taxesOf(await read(own, await runOf(own, '2027-04')))).toEqual(['Asha: 14455.00, Professional tax for October 2026 to March 2027 1250.00', 'Chitra: 7288.00, Professional tax for October 2026 to March 2027 1000.00']);
    });

    it('the last pay takes a tax that was moved past it, once the choice is taken back', async () => {
      const own = await payCompany(FEBRUARY);
      const asha = await paid(own, 'Asha', 18_000, { first: FEBRUARY, totals: { ptSecondHalf: 0 } });
      await decide(own, asha, { notBefore: '2027-09' });
      for (const month of [FEBRUARY, '2027-03', '2027-04', '2027-05']) await setStatus(await runOf(own, month), 'REVIEW');
      at('2027-06-28');
      await prisma.employee.update({ where: { id: asha }, data: { exitDate: parseDay('2027-06-30') } });
      const june = await runOf(own, '2027-06');
      expect((await read(own, june)).payslips[0].notes).toMatchObject([{ code: 'PT_MOVED' }]);
      expect((await page(own, asha)).tax?.halfYears.find(({ halfYear }) => halfYear === OCTOBER_1)).toMatchObject({ canTakeBack: true, takenWith: null, dueWith: '2027-06' });
      await decide(own, asha, { reason: null });
      await calculate(own, june);
      expect(taxesOf(await read(own, june))[0]).toContain('Professional tax for October 2026 to March 2027 1250.00');
    });

    it('many proposals are saved one by one: what changed meanwhile, the own record and another amount stay', async () => {
      const own = await payCompany();
      const [bala, chitra, devi] = [await paid(own, 'Bala', 9_500, { shopId: own.chennai }), await paid(own, 'Chitra', 9_500, { shopId: own.chennai }), await paid(own, 'Devi', 9_500, { shopId: own.chennai })];
      await paid(own, 'Meena', 9_500, { shopId: own.chennai, userId: own.hr.id });
      const sent = proposed(await list(own, { show: 'open' }, own.hr));
      await decide(own, bala, { amount: 425 });
      const { saved, left } = await accept(own, sent.map((one) => (one.employeeId === devi ? { ...one, tax: { ...one.tax!, amount: 830 } } : one)), own.hr);
      expect(saved).toBe(1);
      const [, , ofDevi, ofMeena] = sent.map(({ employeeId }) => left.find((one) => one.employeeId === employeeId)?.text);
      expect([ofDevi, ofMeena]).toEqual(['The amount is another one now. Look again.', expect.stringContaining('This is your own record.')]);
      expect(await prisma.hrPtChoice.findMany({ where: { companyId: own.companyId }, select: { employeeId: true, amount: true, proposed: true }, orderBy: { amount: 'asc' } }))
        .toEqual([{ employeeId: bala, amount: 425, proposed: 930 }, { employeeId: chitra, amount: 930, proposed: 930 }]);
    });

    it('only the Owner and HR hear of a decision, also when there is none', async () => {
      const own = await payCompany();
      const people = [await paid(own, 'Asha', 18_000), await paid(own, 'Chitra', 9_500, { shopId: own.chennai }), await paid(own, 'Free', 9_500, { shopId: own.chennai })];
      await freeFromTax(prisma, own.companyId, people[2]);
      await decide(own, people[1], { amount: 0 });
      for (const user of [own.accountant, own.admin]) {
        for (const id of people) expect((await page(own, id, user)).tax).toBeNull();
        expect((await list(own, {}, user)).people.map(({ tax }) => tax)).toEqual([null, null, null]);
        expect(await story(own, user)).toEqual([]);
        expect(await refusal(decide(own, people[0], { amount: 0 }, { ...user, permissions: own.hr.permissions }))).toBe('403 PEOPLE_READ_ONLY');
      }
      for (const user of [own.owner, own.hr]) expect((await page(own, people[2], user)).tax).toEqual({ free: true, halfYears: [] });
      expect(await story(own, own.hr)).toHaveLength(1);
    });

    it('after the start nobody but the Owner changes whether a part in their own pay counts for professional tax', async () => {
      const own = await payCompany();
      const { id: travel } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'TRV', name: 'Travel', kind: 'TRAVEL', wageGroup: 'ALLOWANCE' } });
      const meena = await paid(own, 'Meena', 18_000, { userId: own.hr.id });
      const from = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.create({ data: { companyId: own.companyId, employeeId: meena, componentId: travel, amount: 500, payType: 'MONTHLY', typedOn: from, effectiveFrom: from } });
      const change = (user: RequestUser, dto: UpdateSalaryComponentDto) => as(own, () => payroll.updateComponent(user, travel, dto));
      expect(await refusal(change(own.hr, { countsForPt: false }))).toBe('403 OWN_RECORD');
      expect(await change(own.owner, { countsForPt: false })).toMatchObject({ countsForPt: false, taxable: true });
      expect(await prisma.salaryComponent.findUniqueOrThrow({ where: { id: travel } })).toMatchObject({ countsForPt: false, taxable: null });
      expect(await change(own.owner, { kind: 'BONUS' })).toMatchObject({ countsForPt: false, taxable: true });
      expect((await as(own, () => history.list(own.owner, { kind: 'pay', take: 10 }))).data.at(-1)?.changes).toMatchObject([{ field: 'component' }, { field: 'countsForPt', from: 'true', to: 'false' }]);
    });

    it('another company decides nothing and reads nothing', async () => {
      const [own, other] = [await payCompany(), await payCompany()];
      const chitra = await paid(own, 'Chitra', 9_500, { shopId: own.chennai });
      const sent = { halfYear: OCTOBER_1, amount: 930, notBefore: null, reason: null, version: 0 };
      expect(await refusal(as(other, () => pay.setTax(other.owner, chitra, sent)))).toBe('404');
      expect(await accept(other, proposed(await list(own)))).toMatchObject({ saved: 0, left: [{ employeeId: chitra }] });
      expect(await prisma.hrPtChoice.count({ where: { companyId: { in: [own.companyId, other.companyId] } } })).toBe(0);
    });

    it('200 people take as many queries as 3', async () => {
      const own = await payCompany();
      const { companyId } = own;
      const crowd = async (count: number) => {
        const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, shopId: own.shopId, employeeCode: `C-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04') }));
        await prisma.employee.createMany({ data: staff });
        const day = parseDay('2026-01-01');
        await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: own.basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, effectiveFrom: day })) });
        const decided = staff.map(({ id }) => ({ companyId, employeeId: id, month: monthStart('2026-10'), enteredById: own.owner.id, enteredAt: new Date() }));
        await prisma.hrPfCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'PF_AND_PENSION' as const, employeeOn: 'CEILING' as const, employerOn: 'CEILING' as const })) });
        await prisma.hrEsiCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'IN' as const })) });
        const before = { companyId, firstMonth: monthStart(JANUARY), pay: 162_000, payWithoutBonus: 162_000, incomeTax: 0, lastYearPay: 216_000, version: 1, changedById: own.owner.id, changedAt: new Date() };
        await prisma.hrOpeningTotals.createMany({ data: staff.map(({ id }) => ({ ...before, employeeId: id })) });
      };
      await crowd(3);
      const january = await runOf(own);
      const works = [() => calculate(own, january), () => read(own, january), () => list(own)];
      const measure = async () => {
        const [counts, seconds]: number[][] = [[], []];
        for (const work of works) {
          const start = performance.now();
          counts.push(await queries.of(work));
          seconds.push((performance.now() - start) / 1000);
        }
        return { counts, seconds };
      };
      await measure();
      const few = await measure();
      await crowd(197);
      await measure();
      const many = await measure();
      expect((await read(own, january)).netTotal).toBe('2891000.00');
      expect(many.counts).toEqual(few.counts);
      expect(many.seconds[0]).toBeLessThan(5);
      expect(many.seconds[1]).toBeLessThan(2);
    });
  });
});

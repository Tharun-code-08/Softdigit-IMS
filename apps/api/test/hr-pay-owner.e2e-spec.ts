import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type HrPayInputKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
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
import type { NewPayInputDto } from '../src/modules/payroll/month/pay-inputs.dto';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { isNumberKind } from '../src/modules/payroll/month/typed-inputs';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { monthStart } from '../src/modules/payroll/pay-months';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { CoversService } from '../src/modules/payroll/statutory/covers.service';
import { EmployeePayService } from '../src/modules/payroll/statutory/employee-pay.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, sendForReview, setCovers, startedFrom } from './helpers/pay-ready';

/** The Owner's own run for the people whose pay is hidden, on a real database (no Redis, no HTTP): who is in which run, and that nobody else is told of it. */
(process.env.DATABASE_URL ? describe : describe.skip)("The Owner's own run (e2e)", () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  let covers: CoversService;
  let pay: EmployeePayService;
  let setup: PaySetupService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  const [JANUARY, FEBRUARY, MARCH] = ['2027-01', '2027-02', '2027-03'];
  type FullRun = Awaited<ReturnType<typeof fullRun>>;
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; admin: RequestUser; manager: RequestUser; basic: string; bonus: string; damage: string };

  /** Noon in India on a day. Only the clock: the database driver needs its timers. */
  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of what is stored. */
  const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
  };

  beforeAll(async () => {
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    inputs = new PayInputsService(prisma, audit, office);
    hiddenPay = new HiddenPayService(prisma, payroll, office, audit);
    history = new HrHistoryService(prisma, office);
    covers = new CoversService(prisma, audit, office);
    pay = new EmployeePayService(prisma, audit, office, payroll);
    setup = new PaySetupService(prisma, audit, payroll, new PayrollBooks(payrollPortStub()));
  });
  beforeEach(() => { at('2027-02-02'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    // Their payslips hold the employees.
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  const RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
  async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id, email } = await prisma.user.create({ data: { name, email: `po-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
  }
  /** Registered for PF and ESI since October 2026. The new payroll makes the runs from January 2027 on. */
  async function payCompany(): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PO${tag}${++seq}`, companyName: `Own ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    const accountant = await login(companyId, 'Kavin', RoleName.ACCOUNTANT, { permissions: ['employee:read', 'employee:write', 'payroll:read'] });
    const [admin, manager] = [await login(companyId, 'Arun', RoleName.ADMIN, { seesPay: true, permissions: ['employee:read', 'employee:write', 'payroll:read'] }), await login(companyId, 'Mani', RoleName.SALES)];
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `PO-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `po-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place: 'TOWN' });
    await startedFrom(prisma, companyId, JANUARY);
    const { id: damage } = await prisma.salaryComponent.create({ data: { companyId, code: 'DAMAGE', name: 'Damage', type: 'DEDUCTION', kind: 'DAMAGE' } });
    const { id: bonus } = await prisma.salaryComponent.create({ data: { companyId, code: 'BONUS', name: 'Bonus', kind: 'BONUS', wageGroup: 'ALLOWANCE' } });
    return { companyId, shopId, owner, hr, accountant, admin, manager, basic: basic.id, bonus, damage };
  }
  type Hired = Partial<Prisma.EmployeeUncheckedCreateInput> & { esi?: 'IN' | 'OUT'; payType?: 'MONTHLY' | 'HOURLY'; isTaxed?: boolean };
  /** Somebody who has worked here for years, is in PF with pension, and is paid to a UPI ID. Free from professional tax, or with the pay of the year before in the opening totals. */
  async function paid(of: Own, name: string, amount: number, { esi = 'IN', payType = 'MONTHLY', isTaxed = false, ...more }: Hired = {}): Promise<string> {
    const { companyId, shopId, owner, basic } = of;
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, payType, joiningDate: parseDay('2024-03-04'), ...more } });
    const day = parseDay('2026-01-01');
    await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId: basic, amount, payType, typedOn: day, createdAt: day, effectiveFrom: day } });
    await setCovers(prisma, { companyId, userId: owner.id, employeeId }, JANUARY, { pf: 'PF_AND_PENSION', esi });
    const totals = { firstMonth: monthStart(JANUARY), pay: amount * 9, payWithoutBonus: amount * 9, incomeTax: 0, lastYearPay: amount * 12, version: 1, changedById: owner.id, changedAt: new Date() };
    if (isTaxed) await prisma.hrOpeningTotals.create({ data: { ...totals, companyId, employeeId } });
    else await freeFromTax(prisma, companyId, employeeId);
    await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'UPI', upiId: `${name.toLowerCase()}@bank`, applied: true, enteredAt: day } });
    return employeeId;
  }
  /** Asha, whose 18,000 are 15,705.00 without PF 2,160 and ESI 135, and Farid, whose 40,000 are 37,000.00 without PF on 25,000. `isTaxed`: Farid owes 1,250 of professional tax as well. */
  async function two(isTaxed = false) {
    const own = await payCompany();
    return { own, asha: await paid(own, 'Asha', 18_000), farid: await paid(own, 'Farid', 40_000, { esi: 'OUT', isTaxed }) };
  }

  type More = Partial<NewPayInputDto> & { user?: RequestUser };
  const type = (of: Own, employeeId: string, kind: HrPayInputKind, value: string, { user = of.hr, ...more }: More = {}) =>
    as(of, () => inputs.add(user, { employeeId, month: JANUARY, kind, key: randomUUID(), reason: 'As told', ...(isNumberKind(kind) ? { number: value, replaces: null } : { amount: value }), ...more }));
  const typedFor = async (of: Own, user: RequestUser, month = JANUARY, ownerOnly = false) => (await as(of, () => inputs.list(user, month, ownerOnly))).people;
  const namesIn = async (...of: Parameters<typeof typedFor>) => (await typedFor(...of)).map(({ employee }) => employee.name);
  const hide = (of: Own, employeeId: string, hidden = true) => as(of, () => hiddenPay.set(of.owner, employeeId, { hidden }));
  const calculate = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.generate(user, runId));
  const create = (of: Own, month: string, ownerOnly?: true, user = ownerOnly ? of.owner : of.hr) =>
    as(of, () => payroll.createRun(user, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), ownerOnly }));
  /** A new run of a month, calculated: that of HR, or the own one of the Owner. */
  const runOf = async (of: Own, month = JANUARY, ownerOnly?: true) => {
    const { id } = await create(of, month, ownerOnly);
    await calculate(of, id);
    return id;
  };
  const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
  const check = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.checkRun(user, runId));
  const review = (of: Own, runId: string, user = of.owner) => as(of, () => sendForReview(payroll, user, runId));
  const approve = async (of: Own, runId: string) => {
    const { netTotal, reviewedAt } = await read(of, runId);
    return as(of, () => payroll.approve(of.owner, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
  };
  const finish = async (of: Own, runId: string) => { await review(of, runId); await approve(of, runId); };
  const sendBack = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.returnToDraft(user, runId, { reason: 'Once more' }));
  const chargeOf = async (runId: string) => (await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).pfAdmin.toFixed(2);
  const netOf = ({ payslips }: FullRun) => Object.fromEntries(payslips.map(({ employee, net }) => [employee.name, net]));
  const story = async (of: Own, user: RequestUser, query: object = {}) => (await as(of, () => history.list(user, { take: 100, ...query }))).data;
  /** The month from which on this reader is asked about the company, and everybody who is open with their own first month. */
  const askedAbout = async (of: Own, user: RequestUser) => {
    const { month, people } = await as(of, () => covers.list(user, { show: 'open' }));
    return [month, people.map(({ employee, esi }) => [employee.name, esi?.open?.month])];
  };
  const refusedWith = (work: Promise<unknown>) => work.then(() => { throw new Error('This was not refused'); }, (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: Record<string, unknown> };
    return { status: error.getStatus(), code, message, details };
  });
  const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });

  /** What is only there once in each of two companies: ids, times, hashes and the numbers of the test. */
  function alike(answer: unknown): unknown {
    const ids = new Map<string, string>();
    return JSON.parse(JSON.stringify(answer)
      .replace(/[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g, (id) => ids.get(id) ?? ids.set(id, `id ${ids.size}`).get(id)!)
      .replace(/[0-9a-f]{64}/g, 'hash').replace(/\d{4}-\d\d-\d\dT[\d:.]+Z/g, 'time').replace(/E-\d{5}/g, 'number'));
  }

  const HALF_YEAR = '2026-10-01';
  const page = (of: Own, employeeId: string, user = of.owner) => as(of, () => pay.of(user, employeeId));
  const halfYearsOf = async (of: Own, employeeId: string, user = of.owner) => (await page(of, employeeId, user)).tax!.halfYears;
  const choose = async (of: Own, employeeId: string, amount: number | null, user = of.owner, confirmsRest?: boolean) => {
    const { version } = await page(of, employeeId, user);
    return as(of, () => pay.setTax(user, employeeId, { halfYear: HALF_YEAR, amount, notBefore: null, reason: 'The rest', version, confirmsRest }));
  };
  /** The points of a run that only the Owner is told. */
  const forOwner = async (of: Own, runId: string, user = of.owner) => (await check(of, runId, user)).lookAt.filter(({ code }) => code === 'PT_WITH_OWNER').map(({ text }) => text);

  /** Every two numbers of an answer, also of its sentences, whose difference is this one. Without ids, days and months. */
  function apart(answer: unknown, difference: number): [number, number][] {
    const numbers = new Set<number>();
    const walk = (value: unknown): void => {
      if (typeof value === 'number') numbers.add(value);
      else if (typeof value === 'string') {
        const text = value.replace(/[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}|[0-9a-f]{64}|\d{4}-\d\d-\d\dT[\d:.]+Z|\d{4}-\d\d(-\d\d)?|E-\d{5}/g, ' ');
        for (const [found] of text.matchAll(/\d[\d,]*(\.\d+)?/g)) numbers.add(Number(found.replace(/,/g, '')));
      } else if (value && typeof value === 'object') Object.values(value).forEach(walk);
    };
    walk(JSON.parse(JSON.stringify(answer)));
    const all = [...numbers].sort((a, b) => a - b);
    return all.flatMap((one) => all.filter((other) => Math.abs(other - one - difference) < 0.005).map((other): [number, number] => [one, other]));
  }

  describe('is a run like that of HR', () => {
    it('for the people whose pay is hidden: made, checked and approved by the Owner, with its own addresses', async () => {
      const { own, asha, farid } = await two();
      expect(await refusedWith(create(own, JANUARY, true))).toEqual({ status: 409, code: 'NOBODY_HIDDEN', message: 'Nobody whose pay you hid is left for a run of January 2027.', details: undefined });
      await hide(own, farid);
      for (const user of [own.hr, own.admin, { ...own.owner, apiKeyId: 'k' }]) {
        expect(await refusedWith(create(own, JANUARY, true, user))).toMatchObject({ status: 403, code: 'OWNER_ONLY', message: 'Only the Owner makes a run for people whose pay is hidden.' });
      }
      // A month of the payroll of before.
      expect(await outcome(create(own, '2026-12', true))).toBe('400 month');
      const ownRun = await runOf(own, JANUARY, true);
      expect(await refusedWith(create(own, JANUARY, true))).toMatchObject({ status: 409, code: 'DUPLICATE_RECORD', message: 'January 2027 already has a run of yours.' });
      const ofHr = await runOf(own);
      expect(await read(own, ownRun)).toMatchObject({ method: 'FULL', ownerOnly: true, status: 'DRAFT', netTotal: '37000.00', employeeCount: 1, ownerOnlyCount: 0, hiddenSinceCount: 0, actions: ['generate', 'review'], outOfDate: false });
      expect(await read(own, ofHr)).toMatchObject({ ownerOnly: false, netTotal: '15705.00', employeeCount: 1, ownerOnlyCount: 1, hiddenSinceCount: 0 });

      const listed = async (types?: 'ALL') => (await as(own, () => payroll.listRuns(own.owner, { types }))).map(({ id, ownerOnly, method, type: kind }) => ({ id, ownerOnly, method, type: kind }));
      // Pages look for the run of a month in this list, so it has one.
      expect(await listed()).toEqual([{ id: ofHr, method: 'FULL', ownerOnly: undefined, type: undefined }]);
      expect(await listed('ALL')).toEqual([{ id: ofHr, ownerOnly: false, method: 'FULL', type: 'MONTHLY' }, { id: ownRun, ownerOnly: true, method: 'FULL', type: 'MONTHLY' }]);

      const { id: order } = await type(own, farid, 'COURT_ORDER', '50000', { user: own.owner });
      await calculate(own, ownRun);
      const { mustFix } = await check(own, ownRun);
      expect(mustFix.map(({ code, link }) => [code, link])).toEqual([['NEGATIVE_NET', `/hr/payroll/runs/${ownRun}?part=Inputs&open=${farid}`]]);
      await as(own, () => inputs.takeOut(own.owner, order));
      await calculate(own, ownRun);
      await finish(own, ownRun);
      expect(await read(own, ownRun)).toMatchObject({ status: 'APPROVED', actions: ['return', 'release'], netTotal: '37000.00' });
      expect(await outcome(as(own, () => payroll.pay(own.owner, ownRun, { expectedNetTotal: '37000.00', paymentReference: 'B-1', paymentDate: '2027-02-02' })))).toBe('409 USE_PAYMENTS');
      // Another login with the role sees it as well.
      expect(await read(own, ownRun, await login(own.companyId, 'Raja', RoleName.OWNER))).toMatchObject({ netTotal: '37000.00' });
      expect((await read(own, ofHr)).payslips.map(({ employeeId }) => employeeId)).toEqual([asha]);
    });

    it('carries what is left of the admin charge, which the run of HR works out alone', async () => {
      const charges: string[][] = [];
      for (const isHrFirst of [true, false]) {
        const { own, farid } = await two();
        await hide(own, farid);
        const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
        for (const runId of isHrFirst ? [ofHr, ownRun] : [ownRun, ofHr]) await finish(own, runId);
        charges.push([await chargeOf(ofHr), await chargeOf(ownRun)]);
        expect((await read(own, ofHr, own.hr)).employer!.pfAdmin).toBe('500.00');
      }
      // 0.5% of 18,000 and 25,000 together is less than the least charge.
      expect(charges).toEqual([['500.00', '0.00'], ['500.00', '500.00']]);
    });

    it('and carries more once the run of HR was sent back and is approved with more pay, but never less', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 40_000, { esi: 'OUT' });
      await prisma.hrPfCover.updateMany({ where: { employeeId: asha }, data: { employeeOn: 'FULL_PAY' } });
      await hide(own, await paid(own, 'Farid', 40_000, { esi: 'OUT' }));
      const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
      await finish(own, ofHr);
      await finish(own, ownRun);
      const charges = async () => [await chargeOf(ofHr), await chargeOf(ownRun)];
      // On 40,000 and 25,000.
      expect(await charges()).toEqual(['500.00', '0.00']);
      const again = async (amount: number) => {
        await sendBack(own, ofHr);
        await prisma.employeeSalaryStructureLine.updateMany({ where: { employeeId: asha }, data: { amount } });
        await calculate(own, ofHr);
        await finish(own, ofHr);
        return charges();
      };
      // On 1,20,000 it is 600, and on 1,45,000 together 725.
      expect(await again(120_000)).toEqual(['600.00', '125.00']);
      expect(await again(40_000)).toEqual(['500.00', '125.00']);
    });
  });

  describe('for nobody else it exists', () => {
    it('each of its addresses answers like one that does not exist', async () => {
      const { own, farid } = await two();
      await hide(own, farid);
      const ownRun = await runOf(own, JANUARY, true);
      const { id: payslipId, lines: [{ id: lineId }] } = await prisma.payslip.findFirstOrThrow({ where: { runId: ownRun }, include: { lines: true } });
      const steps = (user: RequestUser, run: string, payslip: string, line: string): (() => Promise<unknown>)[] => [
        () => payroll.getRun(user, run), () => payroll.checkRun(user, run), () => payroll.generate(user, run), () => payroll.review(user, run),
        () => payroll.approve(user, run, { expectedNetTotal: '37000.00' }), () => payroll.returnToDraft(user, run, { reason: 'Once more' }),
        () => payroll.pay(user, run, { expectedNetTotal: '37000.00', paymentReference: 'B-1', paymentDate: '2027-02-02' }), () => payroll.exportRun(user, run),
        () => payroll.addPayslipLine(user, payslip, { name: 'Bonus', type: 'EARNING', amount: 5 }), () => payroll.removePayslipLine(user, line),
      ];
      const answers = async (user: RequestUser, ...of: [string, string, string]) => {
        const refusals: Awaited<ReturnType<typeof refusedWith>>[] = [];
        for (const step of steps(user, ...of)) refusals.push(await refusedWith(as(own, step)));
        return refusals;
      };
      for (const user of [own.hr, own.accountant, own.admin, own.manager, { ...own.owner, apiKeyId: 'k' }, { ...own.owner, supportSessionId: 's' }]) {
        const [toOwn, toNone] = [await answers(user, ownRun, payslipId, lineId), await answers(user, randomUUID(), randomUUID(), randomUUID())];
        expect([user.role, toOwn]).toEqual([user.role, toNone]);
        expect(new Set(toOwn.map(({ status }) => status))).toEqual(new Set([404]));
      }
      expect(await read(own, ownRun)).toMatchObject({ status: 'DRAFT', netTotal: '37000.00' });
    });

    /** The same two months, with or without the own runs of the Owner. Answers what everybody else gets after each step. */
    async function monthsOf(hasOwn: boolean): Promise<Record<string, unknown>> {
      const { own, asha, farid } = await two();
      const seen: Record<string, unknown> = {};
      const runs: string[] = [];
      const look = async (when: string) => {
        for (const user of [own.hr, own.accountant, own.admin, own.manager]) {
          const answers: unknown[] = [await as(own, () => payroll.listRuns(user)), await as(own, () => payroll.listRuns(user, { types: 'ALL' }))];
          for (const runId of runs) {
            const run = await read(own, runId, user);
            answers.push({ ...run, payslips: [...run.payslips].sort((a, b) => a.employee.name.localeCompare(b.employee.name)) });
            answers.push(run.status === 'APPROVED' ? await refusedWith(check(own, runId, user)) : await check(own, runId, user));
          }
          for (const month of [JANUARY, FEBRUARY]) answers.push(await as(own, () => inputs.list(user, month)));
          answers.push(await as(own, () => covers.list(user, {})), await as(own, () => setup.get(user)));
          // Two lines of one moment have no order, so their texts are sorted.
          for (const query of [{}, { kind: 'run' }, { kind: 'pay' }, { employeeId: farid }]) {
            answers.push((await story(own, user, query)).map(({ action, by, employee, changes, reason }) => JSON.stringify([action, by, employee?.name, changes, reason])).sort());
          }
          answers.push((await as(own, () => history.list(user, { take: 2 }))).meta.hasMore);
          seen[`${when}: ${user.role} ${user.isHr ? 'HR' : ''}`] = alike(answers);
        }
        const audit = await prisma.auditLog.findMany({ where: { companyId: own.companyId }, select: { action: true, entityType: true, entityId: true, oldValues: true, newValues: true, userId: true }, orderBy: [{ createdAt: 'asc' }] });
        seen[`${when}: audit log`] = (alike(audit) as object[]).map((line) => JSON.stringify(line).replace(/id \d+/g, 'id')).sort();
      };

      await type(own, farid, 'EARNING', '500', { componentId: own.bonus });
      await type(own, asha, 'UNPAID_DAYS', '1');
      runs.push(await runOf(own));
      await hide(own, farid);
      await type(own, farid, 'ARREARS_BY_HAND', '100', { user: own.owner });
      const january = hasOwn ? await runOf(own, JANUARY, true) : null;
      await look('both are drafts');
      if (january) await finish(own, january);
      await calculate(own, runs[0], own.hr);
      await look('the own one is approved');
      await review(own, runs[0], own.hr);
      await look('that of HR is in review');
      await approve(own, runs[0]);
      at('2027-03-02');
      runs.push(await runOf(own, FEBRUARY));
      const february = hasOwn ? await runOf(own, FEBRUARY, true) : null;
      if (february) await finish(own, february);
      await look('February');
      await prisma.employee.update({ where: { id: farid }, data: { exitDate: parseDay('2027-02-20'), status: 'ON_NOTICE' } });
      if (february) { await sendBack(own, february); await calculate(own, february); }
      if (january) await sendBack(own, january);
      await sendBack(own, runs[0]);
      await look('everything was sent back');
      const { version } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
      await as(own, () => setup.takeBackStart(own.owner, false, version));
      runs.length = 0;
      const { payHiddenAt } = await prisma.employee.findUniqueOrThrow({ where: { id: farid } });
      // Without a start there is no list of inputs, and nobody is asked about PF.
      for (const user of [own.hr, own.accountant, own.admin, own.manager]) {
        seen[`the start was taken back: ${user.role}`] = alike([await as(own, () => payroll.listRuns(user, { types: 'ALL' })), (await story(own, user)).map(({ action, employee, changes }) => JSON.stringify([action, employee?.name, changes])).sort()]);
      }
      expect(await prisma.payrollRun.count({ where: { companyId: own.companyId } })).toBe(0);
      expect(payHiddenAt).not.toBeNull();
      return seen;
    }

    it('two months are the same for everybody else with an own run and without one', async () => {
      const without = await monthsOf(false);
      at('2027-02-02');
      const withOwn = await monthsOf(true);
      for (const [when, answer] of Object.entries(without)) expect([when, withOwn[when]]).toEqual([when, answer]);
      expect(JSON.stringify(withOwn)).not.toMatch(/37000|37100|40000|OWNERS_RUN|own run/i);
    });

    it('work on it moves nothing that others see of the runs before it', async () => {
      const { own, farid } = await two();
      const gita = await paid(own, 'Gita', 40_000, { esi: 'OUT' });
      await hide(own, farid);
      await hide(own, gita);
      const ofHr = await runOf(own);
      await review(own, ofHr, own.hr);
      await sendBack(own, ofHr, own.hr);
      const told = async () => [await story(own, own.hr, { kind: 'run' }), (await prisma.employee.findMany({ where: { companyId: own.companyId }, orderBy: { id: 'asc' }, select: { payHiddenAt: true } }))];
      const before = await told();
      expect(JSON.stringify(before)).toContain('15705.00');
      const ownRun = await runOf(own, JANUARY, true);
      expect(await told()).toEqual(before);
      await prisma.employee.update({ where: { id: farid }, data: { exitDate: parseDay('2026-12-20'), status: 'EXITED' } });
      expect(await calculate(own, ownRun)).toMatchObject({ created: 1, removed: [{ name: 'Farid' }], netTotal: '37000.00' });
      expect(await told()).toEqual(before);
      const { version } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
      await as(own, () => setup.takeBackStart(own.owner, false, version));
      const [lines, people] = await told();
      expect(people).toEqual(before[1]);
      const deleted = (some: Awaited<ReturnType<typeof story>>) => some.filter(({ action }) => action === 'RUN_DELETED').map(({ runId }) => runId);
      expect((lines as Awaited<ReturnType<typeof story>>).slice(1)).toEqual(before[0]);
      expect(deleted(lines as Awaited<ReturnType<typeof story>>)).toEqual([ofHr]);
      expect(deleted(await story(own, own.owner)).sort()).toEqual([ofHr, ownRun].sort());
    });
  });

  describe('nobody is in two runs, and nobody in none', () => {
    it('hidden after the payroll was approved: that month stays there, and the next one is the Owner\'s', async () => {
      const { own, farid } = await two();
      const january = await runOf(own);
      await finish(own, january);
      await hide(own, farid);
      expect(await outcome(create(own, JANUARY, true))).toBe('409 NOBODY_HIDDEN');
      for (const user of [own.hr, own.accountant]) {
        expect(await read(own, january, user)).toMatchObject({ hiddenSinceCount: 1, ownerOnlyCount: 0, netTotal: null, employeeCount: 1 });
        expect(await as(own, () => payroll.listRuns(user))).toMatchObject([{ id: january, hiddenSinceCount: 1, netTotal: null }]);
      }
      expect(await read(own, january)).toMatchObject({ hiddenSinceCount: 0, ownerOnlyCount: 0, netTotal: '52705.00' });
      // His January is in the list of HR, where only the Owner reads his name.
      expect([await namesIn(own, own.owner), await namesIn(own, own.hr), await namesIn(own, own.owner, JANUARY, true)]).toEqual([['Asha', 'Farid'], ['Asha'], []]);
      expect(await outcome(type(own, farid, 'INCOME_TAX', '5', { user: own.owner }))).toBe('409 RUN_NOT_DRAFT');

      at('2027-03-02');
      const [ofHr, ownRun] = [await runOf(own, FEBRUARY), await runOf(own, FEBRUARY, true)];
      expect([netOf(await read(own, ofHr)), netOf(await read(own, ownRun))]).toEqual([{ Asha: '15705.00' }, { Farid: '37000.00' }]);
      expect((await read(own, ownRun)).payslips[0]).toMatchObject({ lastMonthNet: '37000.00', causes: [] });
      expect(await check(own, ownRun)).toMatchObject({ mustFix: [], lookAt: [], comparedWith: null });
    });

    it('the Owner is told in every state of the payroll how many people are missing in it, and nobody else', async () => {
      const { own, farid } = await two();
      await hide(own, farid);
      const ofHr = await runOf(own);
      const told = async () => {
        const counts: [number, number][] = [];
        for (const user of [own.owner, own.hr, own.accountant]) {
          const { ownerOnlyCount, hiddenSinceCount } = await read(own, ofHr, user);
          counts.push([ownerOnlyCount, hiddenSinceCount]);
        }
        return counts;
      };
      const expected = [[1, 0], [0, 0], [0, 0]];
      expect(await told()).toEqual(expected);
      await review(own, ofHr);
      expect(await told()).toEqual(expected);
      await approve(own, ofHr);
      expect(await told()).toEqual(expected);
      expect(await read(own, ofHr)).toMatchObject({ status: 'APPROVED', outOfDate: false, notCalculated: [], payGaps: [] });
      await prisma.payrollRun.update({ where: { id: ofHr }, data: { status: 'PAID' } });
      expect(await told()).toEqual(expected);
    });

    it('hidden while the payroll is a draft: out of it, and into the own run with what HR typed', async () => {
      const { own, farid } = await two();
      const ofHr = await runOf(own);
      await type(own, farid, 'EARNING', '500', { componentId: own.bonus });
      await calculate(own, ofHr);
      expect(await hide(own, farid)).toMatchObject({ removedFromDrafts: [{ runId: ofHr, period: JANUARY }] });
      const ownRun = await runOf(own, JANUARY, true);
      expect([netOf(await read(own, ofHr)), netOf(await read(own, ownRun))]).toEqual([{ Asha: '15705.00' }, { Farid: '37500.00' }]);
      expect(await read(own, ofHr)).toMatchObject({ outOfDate: false });
    });

    it('shown after the own run was finished: that month stays the Owner\'s for good, and the next one is with HR, who hears nothing of it', async () => {
      const { own, farid } = await two(true);
      await hide(own, farid);
      const ownRun = await runOf(own, JANUARY, true);
      await finish(own, ownRun);
      await hide(own, farid, false);
      const january = await runOf(own);
      expect(await read(own, january)).toMatchObject({ netTotal: '15705.00', ownerOnlyCount: 1 });
      // 40,000 less PF 3,000 and professional tax 1,250.
      expect(await read(own, ownRun)).toMatchObject({ netTotal: '35750.00', status: 'APPROVED' });
      expect([await namesIn(own, own.hr), await namesIn(own, own.owner, JANUARY, true)]).toEqual([['Asha'], ['Farid']]);
      expect(await refusedWith(type(own, farid, 'INCOME_TAX', '5'))).toEqual({ status: 409, code: 'NOT_IN_RUN', message: 'The Owner has January 2027 of Farid.', details: undefined });
      await finish(own, january);
      // As it would be without an own run.
      expect(await outcome(type(own, farid, 'INCOME_TAX', '5'))).toBe('409 RUN_NOT_DRAFT');

      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      const ofFarid = async (user: RequestUser) => (await read(own, february, user)).payslips.find(({ employeeId }) => employeeId === farid);
      // The tax was taken in January, so nothing is left of it.
      expect((await read(own, february, own.hr)).netTotal).toBe('52705.00');
      for (const user of [own.hr, own.accountant]) {
        expect(await ofFarid(user)).toMatchObject({ net: '37000.00', lastMonthNet: null, causes: [] });
        const seen = await check(own, february, user);
        expect([seen.lookAt, seen.salaryChanged, seen.comparedWith]).toEqual([[], [], JANUARY]);
      }
      expect(await ofFarid(own.owner)).toMatchObject({ lastMonthNet: '35750.00', causes: ['Professional tax ₹1,250, only in January 2027'] });
      // Only the Owner reads what became of the tax.
      expect((await halfYearsOf(own, farid, own.hr)).map(({ halfYear }) => halfYear)).toEqual(['2027-04-01']);
      expect((await halfYearsOf(own, farid)).find(({ halfYear }) => halfYear === HALF_YEAR)).toMatchObject({ settled: true, amount: 1_250, open: null, taken: '1250.00', takenWith: null });
      expect((await as(own, () => covers.list(own.hr, {}))).people.find(({ employee }) => employee.id === farid)).toMatchObject({ tax: null });
    });

    it('a rest of the professional tax of which the own run took something is taken once, and only when the Owner chooses it', async () => {
      const { own, farid } = await two(true);
      await hide(own, farid);
      const ownRun = await runOf(own, JANUARY, true);
      await finish(own, ownRun);
      await hide(own, farid, false);
      await finish(own, await runOf(own));
      await prisma.hrLocalBodyRate.updateMany({ where: { companyId: own.companyId }, data: { amounts: [0, 135, 315, 690, 1025, 1400] } });
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      const slipOf = async (runId: string, user = own.owner) => (await read(own, runId, user)).payslips.find(({ employeeId }) => employeeId === farid)!;
      const taxesOf = async (runId: string, user?: RequestUser) => (await slipOf(runId, user)).lines.filter(({ kind }) => kind === 'PROFESSIONAL_TAX').map(({ name, amount, detail }) => ({ name, amount, detail }));
      expect(await read(own, february, own.hr)).toMatchObject({ notCalculated: [], netTotal: '52705.00' });
      expect(await taxesOf(february)).toEqual([]);

      const refusal = { status: 409, code: 'OWNER_DECIDES', message: 'Ask the Owner.', details: undefined };
      for (const amount of [1_400, 0, null]) expect(await refusedWith(choose(own, farid, amount, own.hr))).toEqual(refusal);
      const { version } = await page(own, farid, own.hr);
      const yes = { employeeId: farid, version, pf: null, esi: null, tax: { halfYear: HALF_YEAR, amount: 1_400 } };
      expect(await as(own, () => covers.accept(own.hr, { people: [yes] }))).toEqual({ saved: 0, left: [{ employeeId: farid, text: 'Ask the Owner.' }] });

      // The Owner reads what was taken, what the rule gives now, and what the own run holds of the year before.
      const [april, october] = await halfYearsOf(own, farid);
      expect(october).toMatchObject({ halfYear: HALF_YEAR, settled: true, amount: 1_400, chosen: false, taken: '1250.00', takenWith: null, open: null });
      const asked = { halfYear: '2027-04-01', open: 'NO_INCOME', why: 'Worked out with months that the Owner has.' };
      expect(april).toMatchObject({ ...asked, link: `/hr/payroll/runs/${ownRun}` });
      expect(await halfYearsOf(own, farid, own.hr)).toMatchObject([{ ...asked, link: null }]);

      expect(await refusedWith(choose(own, farid, 1_400))).toMatchObject({ status: 400, message: 'HR and the Accountant can work out from the rest what your own run took. Confirm that you have read this.', details: { field: 'confirmsRest' } });
      expect((await choose(own, farid, 1_400, own.owner, true)).tax!.halfYears[1]).toMatchObject({ ownTook: '1250.00', chosen: true, takenWith: FEBRUARY, by: 'Suganya', why: 'The Owner chose ₹1,400.' });
      expect(await read(own, february)).toMatchObject({ outOfDate: true });
      await calculate(own, february);
      // 37,000 less the 150 that 1,400 is above 1,250.
      const line = { name: 'Professional tax', amount: '150.00', detail: { of: 'PROFESSIONAL_TAX', halfYear: HALF_YEAR, place: { id: expect.any(String), name: 'Madurai' }, income: null, amount: null, taken: null, chosen: false, law: expect.any(Object) } };
      for (const user of [own.owner, own.hr, own.accountant]) expect([(await slipOf(february, user)).net, await taxesOf(february, user)]).toEqual(['36850.00', [line]]);

      expect(apart({ whole: '₹1,400 for October 2026', lines: [{ amount: '150.00' }] }, 1_250)).toEqual([[150, 1_400]]);
      const nothingApart = async (runId: string, month: string) => {
        for (const user of [own.hr, own.accountant]) {
          const answers = {
            run: await read(own, runId, user), check: await check(own, runId, user), page: await page(own, farid, user), list: await as(own, () => covers.list(user, {})),
            runs: await as(own, () => payroll.listRuns(user)), history: await story(own, user), inputs: await as(own, () => inputs.list(user, month)),
          };
          for (const [what, answer] of Object.entries(answers)) expect([user.role, what, apart(answer, 1_250)]).toEqual([user.role, what, []]);
          expect(JSON.stringify(answers)).not.toMatch(/The rest/);
        }
      };
      await nothingApart(february, FEBRUARY);
      const decided = async (user: RequestUser) => (await story(own, user)).filter(({ action }) => action === 'PAY_TAX_SET').length;
      expect([await decided(own.hr), await decided(own.accountant), await decided(own.owner)]).toEqual([0, 0, 1]);

      await finish(own, february);
      at('2027-04-02');
      const march = await runOf(own, MARCH);
      expect(await taxesOf(march)).toEqual([]);

      // The own run goes back to draft: nothing changes for HR, and the Owner has a point.
      expect(await forOwner(own, march)).toEqual([]);
      const pageOfHr = await page(own, farid, own.hr);
      await sendBack(own, ownRun);
      for (const user of [own.owner, own.hr, own.accountant]) expect(await read(own, march, user)).toMatchObject({ outOfDate: false, notCalculated: [], netTotal: '52705.00' });
      await calculate(own, march);
      expect(await taxesOf(march)).toEqual([]);
      expect(await page(own, farid, own.hr)).toEqual(pageOfHr);
      expect(await refusedWith(choose(own, farid, 690, own.hr))).toEqual(refusal);
      await nothingApart(march, MARCH);
      expect(await forOwner(own, march)).toEqual(['Your own run that takes the professional tax for October 2026 to March 2027 is a draft, so this run takes none of it. Finish yours, or calculate it again.']);
      expect(await forOwner(own, march, own.hr)).toEqual([]);
      // 1,400 less the 150 of February.
      expect(await calculate(own, ownRun)).toMatchObject({ created: 1, netTotal: '35750.00' });
      await finish(own, ownRun);
      expect(await read(own, march)).toMatchObject({ outOfDate: false });
      const { _sum } = await prisma.payslipStatutory.aggregate({ where: { payslip: { employeeId: farid, run: { status: 'APPROVED' } } }, _sum: { professionalTax: true, professionalTaxBefore: true } });
      expect([_sum.professionalTax?.toNumber(), _sum.professionalTaxBefore?.toNumber()]).toEqual([1_400, 0]);
    });

    it('shown while the own run is a draft: the tax goes back to HR once that is calculated without him', async () => {
      const { own, farid } = await two(true);
      await hide(own, farid);
      const ownRun = await runOf(own, JANUARY, true);
      await hide(own, farid, false);
      const january = await runOf(own);
      const slip = async (user = own.owner) => (await read(own, january, user)).payslips.find(({ employeeId }) => employeeId === farid)!;
      expect(await slip()).toMatchObject({ net: '37000.00', notes: [{ code: 'PT_WITH_OWNER' }] });
      expect(await slip(own.hr)).toMatchObject({ net: '37000.00', notes: [] });
      expect((await halfYearsOf(own, farid, own.hr)).map(({ halfYear }) => halfYear)).not.toContain(HALF_YEAR);
      expect(await calculate(own, ownRun)).toMatchObject({ created: 0 });
      await calculate(own, january);
      expect(await slip(own.hr)).toMatchObject({ net: '35750.00', notes: [], lines: expect.arrayContaining([expect.objectContaining({ kind: 'PROFESSIONAL_TAX', amount: '1250.00', detail: expect.objectContaining({ amount: 1_250, taken: '0.00' }) })]) });
      expect((await halfYearsOf(own, farid, own.hr)).find(({ halfYear }) => halfYear === HALF_YEAR)).toMatchObject({ amount: 1_250, open: null });
    });

    it('a run of HR of a month before keeps the tax that it took itself when it is calculated again', async () => {
      const { own, farid } = await two(true);
      const amounts = (most: number) => prisma.hrLocalBodyRate.updateMany({ where: { companyId: own.companyId }, data: { amounts: [0, 135, 315, 690, 900, most] } });
      await amounts(1_000);
      const january = await runOf(own);
      await finish(own, january);
      await amounts(1_250);
      await hide(own, farid);
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY, true);
      // 37,000 less the 250 that January has not taken.
      expect(await read(own, february)).toMatchObject({ netTotal: '36750.00' });
      await finish(own, february);
      await hide(own, farid, false);
      await sendBack(own, january);
      await calculate(own, january);
      const slip = async (user: RequestUser) => (await read(own, january, user)).payslips.find(({ employeeId }) => employeeId === farid)!;
      for (const user of [own.owner, own.hr]) {
        expect(await slip(user)).toMatchObject({ net: '36000.00', lines: expect.arrayContaining([expect.objectContaining({ kind: 'PROFESSIONAL_TAX', amount: '1000.00', detail: expect.objectContaining({ income: null, amount: null, taken: null }) })]) });
      }
      expect(await forOwner(own, january)).toEqual(['This run takes ₹1,000 of professional tax for October 2026 to March 2027, because your own run of a later month took ₹250. Look whether both are right.']);
      expect(await forOwner(own, january, own.hr)).toEqual([]);
    });

    it('a choice that the Owner made while the pay was hidden is read and changed by nobody else', async () => {
      const { own, farid } = await two();
      // Joined in the half-year, so somebody has to choose.
      await prisma.hrPersonStatutory.deleteMany({ where: { employeeId: farid } });
      await prisma.employee.update({ where: { id: farid }, data: { joiningDate: parseDay('2026-11-18') } });
      await hide(own, farid);
      await choose(own, farid, 0);
      await finish(own, await runOf(own, JANUARY, true));
      await hide(own, farid, false);
      await finish(own, await runOf(own));
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      expect(await read(own, february, own.hr)).toMatchObject({ notCalculated: [], netTotal: '52705.00' });
      expect((await halfYearsOf(own, farid, own.hr)).map(({ halfYear }) => halfYear)).toEqual(['2027-04-01']);
      expect((await halfYearsOf(own, farid)).find(({ halfYear }) => halfYear === HALF_YEAR)).toMatchObject({ settled: true, ownTook: '0.00', amount: 0, chosen: true, by: 'Suganya' });
      for (const amount of [690, null]) expect(await outcome(choose(own, farid, amount, own.hr))).toBe('409 OWNER_DECIDES');
      expect(JSON.stringify([await story(own, own.hr), await page(own, farid, own.hr), await as(own, () => covers.list(own.hr, {}))])).not.toMatch(/The rest|PAY_TAX_SET/);
      // Taken back by the Owner, HR is asked as about everybody.
      await choose(own, farid, null);
      await calculate(own, february);
      expect((await read(own, february, own.hr)).notCalculated).toMatchObject([{ employeeId: farid, reason: 'PT_NOT_DECIDED' }]);
    });

    it('where only the Owner can choose the amount, others are sent to the Owner', async () => {
      const { own, farid } = await two();
      // Joined in the half-year, so somebody has to choose.
      await prisma.hrPersonStatutory.deleteMany({ where: { employeeId: farid } });
      await prisma.employee.update({ where: { id: farid }, data: { joiningDate: parseDay('2026-11-18') } });
      await choose(own, farid, 690, own.hr);
      const january = await runOf(own);
      await finish(own, january);
      await hide(own, farid);
      await choose(own, farid, 1_250);
      await finish(own, await runOf(own, FEBRUARY, true));
      await hide(own, farid, false);
      await choose(own, farid, null);
      await sendBack(own, january);
      await calculate(own, january);
      expect((await read(own, january, own.hr)).notCalculated).toMatchObject([{ employeeId: farid, reason: 'PT_NOT_DECIDED', text: 'Ask the Owner. Only the Owner chooses the professional tax for October 2026 to March 2027.', link: `/hr/employees/${farid}` }]);
      const taxFor = async (user: RequestUser) => (await as(own, () => covers.list(user, {}))).people.find(({ employee }) => employee.id === farid)!.tax;
      const waits = { halfYear: HALF_YEAR, open: 'NO_INCOME', amount: null, notBefore: null, link: null };
      expect(await taxFor(own.hr)).toEqual({ ...waits, why: 'Ask the Owner.', asksOwner: true });
      expect(await taxFor(own.owner)).toEqual({ ...waits, why: 'Your own run of a later month took a part of it.' });
      await choose(own, farid, 1_250, own.owner, true);
      expect(await taxFor(own.hr)).toBeNull();
    });

    it('an amount that is raised while the pay is hidden is confirmed as well, once an own run took a part', async () => {
      const { own, farid } = await two();
      // Joined in the half-year, so somebody has to choose.
      await prisma.hrPersonStatutory.deleteMany({ where: { employeeId: farid } });
      await prisma.employee.update({ where: { id: farid }, data: { joiningDate: parseDay('2026-11-18') } });
      await hide(own, farid);
      await choose(own, farid, 690);
      const january = await runOf(own, JANUARY, true);
      // A draft has taken nothing yet.
      const october = async () => (await halfYearsOf(own, farid)).find(({ halfYear }) => halfYear === HALF_YEAR)!;
      expect(await october()).not.toHaveProperty('ownTook');
      await finish(own, january);
      expect(await october()).toMatchObject({ ownTook: '690.00', taken: '690.00' });
      expect(await outcome(choose(own, farid, 1_250))).toBe('400 confirmsRest');
      expect(await outcome(choose(own, farid, 1_250, own.owner, true))).toBe('done');
      expect(await outcome(choose(own, farid, 315))).toBe('done');
    });

    it('HR approves without a word of what is left to the Owner, who is told of the person', async () => {
      const { own, farid } = await two(true);
      const { companyId } = own;
      await prisma.hrCompanyRule.create({ data: { companyId, key: 'PAYROLL_APPROVAL', value: 'HR', validFrom: parseDay('2026-12-01'), reason: 'x', setById: own.owner.id } });
      // The record of Meena is known, and she is paid in none of these runs.
      const { id: ownEmployeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name: 'Meena', exitDate: parseDay('2026-06-30'), status: 'EXITED', isActive: false } });
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: own.hr.id, companyId } }, data: { ownEmployeeId } });
      const approveAsHr = async (runId: string) => {
        await review(own, runId, own.hr);
        const { netTotal, reviewedAt } = await read(own, runId, own.hr);
        return as(own, () => payroll.approve(own.hr, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
      };
      const lines = () => prisma.hrHistory.findMany({ where: { companyId, action: 'PAY_TAX_LEFT' }, select: { employeeId: true, ownerOnly: true, actorId: true, changes: true, alerts: { select: { kind: true, marked: true } } } });
      await hide(own, farid);
      await finish(own, await runOf(own, JANUARY, true));
      await hide(own, farid, false);
      await approveAsHr(await runOf(own));
      expect(await lines()).toEqual([]);
      await prisma.hrLocalBodyRate.updateMany({ where: { companyId }, data: { amounts: [0, 135, 315, 690, 1025, 1400] } });
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      const audited = await prisma.auditLog.count({ where: { companyId } });
      expect(await approveAsHr(february)).toMatchObject({ status: 'APPROVED' });
      expect(await lines()).toEqual([{ employeeId: farid, ownerOnly: true, actorId: own.hr.id, changes: [{ field: 'month', to: FEBRUARY }], alerts: [{ kind: 'PAY', marked: true }] }]);
      const actions = async (user: RequestUser) => (await story(own, user)).map(({ action }) => action);
      expect(await actions(own.owner)).toContain('PAY_TAX_LEFT');
      for (const user of [own.hr, own.accountant]) expect(await actions(user)).not.toContain('PAY_TAX_LEFT');
      expect(JSON.stringify(await prisma.auditLog.findMany({ where: { companyId }, skip: audited, orderBy: { createdAt: 'asc' }, select: { newValues: true, entityType: true } }))).not.toMatch(/TAX|tax/);
    });

    it('shown on 1 September, after the own August took the tax: nobody is asked about it, and nothing more is taken', async () => {
      at('2027-02-01');
      const { own, farid } = await two(true);
      await hide(own, farid);
      const months = ['2027-01', '2027-02', '2027-03', '2027-04', '2027-05', '2027-06', '2027-07', '2027-08'];
      let august = '';
      for (const [i, month] of months.entries()) {
        at(`${months[i + 1] ?? '2027-09'}-01`);
        august = await runOf(own, month, true);
        await finish(own, august);
        if (month === '2027-08') await hide(own, farid, false);
        await finish(own, await runOf(own, month));
      }
      // 40,000 less PF 3,000 and professional tax 1,250.
      expect(await read(own, august)).toMatchObject({ netTotal: '35750.00' });
      const ofFarid = async (user: RequestUser) => (await as(own, () => covers.list(user, {}))).people.find(({ employee }) => employee.id === farid)!;
      expect([(await ofFarid(own.hr)).tax, (await ofFarid(own.owner)).tax]).toEqual([null, null]);
      expect((await halfYearsOf(own, farid, own.hr)).map(({ halfYear }) => halfYear)).not.toContain('2027-04-01');
      // Nine months of 40,000 before the first month and three after it, by half.
      expect((await halfYearsOf(own, farid)).find(({ halfYear }) => halfYear === '2027-04-01')).toMatchObject({
        settled: true, open: null, income: 240_000, amount: 1_250, taken: '1250.00', takenWith: null, why: '₹2,40,000 in half of April 2026 to March 2027: ₹1,250 in Madurai.',
      });
      at('2027-10-02');
      const september = await read(own, await runOf(own, '2027-09'), own.hr);
      expect(september).toMatchObject({ notCalculated: [], netTotal: '52705.00' });
      expect(september.payslips.flatMap(({ lines }) => lines).filter(({ kind }) => kind === 'PROFESSIONAL_TAX')).toEqual([]);
    });

    it('an own month that is not finished leads the Owner to the own run', async () => {
      const { own, farid } = await two(true);
      await hide(own, farid);
      for (const [month, day] of [[JANUARY, '2027-02-02'], [FEBRUARY, '2027-03-02']]) {
        at(day);
        await finish(own, await runOf(own, month, true));
      }
      at('2027-04-02');
      const april = async () => (await halfYearsOf(own, farid)).find(({ halfYear }) => halfYear === '2027-04-01');
      const waits = { open: 'NO_INCOME', why: 'The pay of March 2027 is not finished yet.' };
      expect(await april()).toMatchObject({ ...waits, link: null });
      const march = await runOf(own, MARCH, true);
      expect(await april()).toMatchObject({ ...waits, link: `/hr/payroll/runs/${march}` });
    });

    it('before the own run is sent back or for review the Owner reads that a payroll in review counts with it', async () => {
      const { own, farid } = await two(true);
      await hide(own, farid);
      const january = await runOf(own, JANUARY, true);
      await finish(own, january);
      await hide(own, farid, false);
      await finish(own, await runOf(own));
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      expect(await read(own, january)).toHaveProperty('warning', null);
      await review(own, february, own.hr);
      const warning = 'The payroll of February 2027 is in review and counts with what this run takes. It can be out of date when this run changes.';
      expect(await read(own, january)).toHaveProperty('warning', warning);
      await sendBack(own, january);
      expect(await read(own, january)).toHaveProperty('warning', warning);
      // What the own run took still counts while it is a draft.
      expect(await read(own, february)).toMatchObject({ outOfDate: false });
      for (const user of [own.owner, own.hr]) expect(await read(own, february, user)).not.toHaveProperty('warning');
    });

    it('shown while the own run is a draft: into the payroll, or he stays when that one is finished, until it goes back', async () => {
      const { own, farid } = await two();
      await hide(own, farid);
      const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
      await hide(own, farid, false);
      expect([(await read(own, ofHr)).outOfDate, (await read(own, ownRun)).outOfDate]).toEqual([true, true]);
      expect([await outcome(review(own, ofHr)), await outcome(review(own, ownRun))]).toEqual(['409 RUN_OUT_OF_DATE', '409 RUN_OUT_OF_DATE']);
      await hide(own, farid);
      await finish(own, ofHr);
      await hide(own, farid, false);
      expect(await read(own, ownRun)).toMatchObject({ outOfDate: false, employeeCount: 1 });
      expect(await calculate(own, ownRun)).toMatchObject({ created: 1, netTotal: '37000.00' });
      expect([await namesIn(own, own.owner), await namesIn(own, own.owner, JANUARY, true)]).toEqual([['Asha'], ['Farid']]);
      await sendBack(own, ofHr);
      expect([(await read(own, ofHr)).outOfDate, (await read(own, ownRun)).outOfDate]).toEqual([true, true]);
      await calculate(own, ofHr);
      expect(await calculate(own, ownRun)).toMatchObject({ created: 0, netTotal: '0.00' });
      expect(netOf(await read(own, ofHr))).toEqual({ Asha: '15705.00', Farid: '37000.00' });
      // An own run without anybody stays, and is not sent.
      expect(await outcome(review(own, ownRun))).toBe('400');
    });

    it('and stays there while something about the month has to be put right, because no other run can take it', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const devi = await paid(own, 'Devi', 110, { esi: 'OUT', payType: 'HOURLY' });
      await hide(own, devi);
      const { id: hours } = await type(own, devi, 'HOURS', '160', { user: own.owner });
      const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
      // 17,600 less 12%.
      expect(await read(own, ownRun)).toMatchObject({ netTotal: '15488.00', employeeCount: 1 });
      await finish(own, ofHr);
      await hide(own, devi, false);
      await as(own, () => inputs.takeOut(own.owner, hours));
      // The payslip of before is still there, so calculating helps once. A second time changes nothing.
      expect(await read(own, ownRun)).toMatchObject({ outOfDate: true });
      for (const round of [1, 2]) {
        expect([round, await calculate(own, ownRun)]).toMatchObject([round, { created: 0, removed: [], netTotal: '0.00', employeeCount: 0, notCalculated: [{ employeeId: devi, reason: 'HOURS_MISSING' }] }]);
        expect(await read(own, ownRun)).toMatchObject({ payslips: [], employeeCount: 0, netTotal: '0.00', outOfDate: false, notCalculated: [{ employeeId: devi }] });
        expect(await check(own, ownRun)).toMatchObject({ upToDate: true, mustFix: [{ code: 'HOURS_MISSING', employeeId: devi }], lookAt: [] });
        expect(await refusedWith(review(own, ownRun))).toMatchObject({ status: 409, code: 'RUN_NOT_READY', message: 'This run cannot be sent for review yet. 1 point must be put right first.' });
      }
      expect(await prisma.payslipStatutory.count({ where: { payslip: { runId: ownRun } } })).toBe(0);
      expect([await namesIn(own, own.owner), await namesIn(own, own.owner, JANUARY, true)]).toEqual([['Asha'], ['Devi']]);

      await type(own, devi, 'HOURS', '100', { user: own.owner });
      expect(await read(own, ownRun)).toMatchObject({ outOfDate: true, notCalculated: [] });
      expect(await calculate(own, ownRun)).toMatchObject({ created: 1, netTotal: '9680.00', employeeCount: 1 });
      expect(await read(own, ownRun)).toMatchObject({ outOfDate: false, payslips: [{ net: '9680.00' }] });
      await finish(own, ownRun);
    });

    it('shown when the payroll is finished and the own draft was not calculated with him yet: the draft says so, and takes him', async () => {
      const { own, farid } = await two();
      await hide(own, await paid(own, 'Gita', 40_000, { esi: 'OUT' }));
      const ownRun = await runOf(own, JANUARY, true);
      const ofHr = await runOf(own);
      await hide(own, farid);
      await calculate(own, ofHr);
      await finish(own, ofHr);
      await hide(own, farid, false);
      const places = () => prisma.payslip.findMany({ where: { employeeId: farid }, select: { runId: true, calcHash: true, lines: true } });
      expect(await places()).toEqual([{ runId: ownRun, calcHash: null, lines: [] }]);
      const waiting = { outOfDate: true, employeeCount: 1, netTotal: '37000.00', notCalculated: [], payslips: [{ employee: { name: 'Gita' } }] };
      expect(await read(own, ownRun)).toMatchObject(waiting);
      expect(await outcome(review(own, ownRun))).toBe('409 RUN_OUT_OF_DATE');
      // Hidden and shown once more, there is still one.
      await hide(own, farid);
      await hide(own, farid, false);
      expect(await places()).toHaveLength(1);
      // Nobody else hears of it.
      expect(await read(own, ofHr, own.hr)).toMatchObject({ status: 'APPROVED', employeeCount: 1, netTotal: '15705.00', ownerOnlyCount: 0, hiddenSinceCount: 0 });
      expect(await calculate(own, ownRun)).toMatchObject({ created: 2, netTotal: '74000.00', employeeCount: 2 });
      expect(await read(own, ownRun)).toMatchObject({ outOfDate: false });
      await finish(own, ownRun);
      expect((await places()).map(({ runId }) => runId)).toEqual([ownRun]);
    });

    it('and so does somebody whose hours were missing all the time', async () => {
      const { own } = await two();
      const devi = await paid(own, 'Devi', 110, { esi: 'OUT', payType: 'HOURLY' });
      await hide(own, await paid(own, 'Gita', 40_000, { esi: 'OUT' }));
      await hide(own, devi);
      const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
      const missing = { outOfDate: false, employeeCount: 1, netTotal: '37000.00', notCalculated: [{ employeeId: devi, reason: 'HOURS_MISSING' }] };
      expect(await read(own, ownRun)).toMatchObject(missing);
      await finish(own, ofHr);
      await hide(own, devi, false);
      expect(await read(own, ownRun)).toMatchObject(missing);
      expect(await outcome(review(own, ownRun))).toBe('409 RUN_NOT_READY');
      await type(own, devi, 'HOURS', '100', { user: own.owner });
      // 37,000 and 11,000 less 12%.
      expect(await calculate(own, ownRun)).toMatchObject({ created: 2, netTotal: '46680.00', notCalculated: [] });
      await finish(own, ownRun);
    });

    it('nobody gets a place for a month that is held, that another run can still take, or in which they do not work here', async () => {
      const { own, farid } = await two();
      await hide(own, await paid(own, 'Gita', 40_000, { esi: 'OUT' }));
      const newcomer = await paid(own, 'Hari', 40_000, { esi: 'OUT', joiningDate: parseDay('2027-02-01') });
      const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
      const again = async (employeeId: string) => { await hide(own, employeeId); await hide(own, employeeId, false); };
      const count = () => prisma.payslip.count({ where: { runId: ownRun } });
      // The payroll of January is a draft, so it takes him.
      await again(farid);
      expect(await count()).toBe(1);
      await calculate(own, ofHr);
      await finish(own, ofHr);
      await again(farid);
      await again(newcomer);
      expect(await count()).toBe(1);
      expect(await read(own, ownRun)).toMatchObject({ outOfDate: false });
    });

    it('nobody is hidden for a month whose own run is finished while the payroll of it is not', async () => {
      const { own, farid } = await two();
      const gita = await paid(own, 'Gita', 40_000, { esi: 'OUT' });
      const newcomer = await paid(own, 'Hari', 40_000, { esi: 'OUT', joiningDate: parseDay('2027-02-01') });
      await hide(own, gita);
      const ownRun = await runOf(own, JANUARY, true);
      await finish(own, ownRun);
      const refusal = {
        status: 409, code: 'OWNERS_RUN_FINISHED', details: { run: { id: ownRun, month: JANUARY, ownerOnly: true } },
        message: 'Your own run of January 2027 is finished, and the payroll of January is not. Hide this pay after that payroll is approved, or send your own run back first.',
      };
      // Without a payroll of January, and with a draft of it.
      expect(await refusedWith(hide(own, farid))).toEqual(refusal);
      const ofHr = await runOf(own);
      expect(await refusedWith(hide(own, farid))).toEqual(refusal);
      expect(await prisma.employee.findUniqueOrThrow({ where: { id: farid } })).toMatchObject({ payHiddenAt: null });
      expect((await read(own, ofHr)).payslips).toHaveLength(2);
      // Somebody who does not belong to January, and somebody whose January the own run holds.
      expect(await outcome(hide(own, newcomer))).toBe('done');
      await hide(own, gita, false);
      expect(await outcome(hide(own, gita))).toBe('done');

      await finish(own, ofHr);
      expect(await outcome(hide(own, farid))).toBe('done');
      // Sent back now, the payroll would give him up, and the own run takes nobody.
      expect(await refusedWith(sendBack(own, ofHr))).toEqual({ ...refusal, message: 'Your own run of January 2027 is finished, and this one holds pay that you have hidden since. Send your own run back first.' });
      expect(await outcome(sendBack(own, ofHr, own.hr))).toBe('403 PAY_HIDDEN');
      await sendBack(own, ownRun);
      expect(await outcome(sendBack(own, ofHr))).toBe('done');
      await calculate(own, ofHr);
      await calculate(own, ownRun);
      expect([netOf(await read(own, ofHr)), Object.keys(netOf(await read(own, ownRun))).sort()]).toEqual([{ Asha: '15705.00' }, ['Farid', 'Gita']]);
    });
  });

  describe('what is left over of a month', () => {
    /** January of HR with Farid in it, who owes 1,000 of a damage of 18,000: half of his 40,000 less PF 3,000 is 17,000. Then he is hidden. */
    async function withRest(hasOwn: boolean) {
      const { own, farid } = await two();
      await type(own, farid, 'DEDUCTION', '18000', { componentId: own.damage });
      const january = await runOf(own);
      await finish(own, january);
      await hide(own, farid);
      at('2027-03-02');
      const february = hasOwn ? await runOf(own, FEBRUARY, true) : null;
      if (february) await finish(own, february);
      return { own, farid, january, february };
    }

    it('is taken by the own run, which the Owner hears of when January is to go back', async () => {
      const { own, january, february } = await withRest(true);
      expect(await read(own, february!)).toMatchObject({ netTotal: '36000.00' });
      expect(await refusedWith(sendBack(own, january))).toEqual({
        status: 409, code: 'LATER_RUN_USES_IT', details: { run: { id: february, month: FEBRUARY, ownerOnly: true, type: 'MONTHLY' } },
        message: 'Your own run for February 2027 already stands on this one: it takes what was left over here, or PF that was missed. Send that run back first.',
      });
      await sendBack(own, february!);
      expect(await outcome(sendBack(own, january))).toBe('done');
    });

    it('others are refused each step in the same words with an own run and without one', async () => {
      const answers: unknown[] = [];
      for (const hasOwn of [false, true]) {
        at('2027-02-02');
        const { own, january } = await withRest(hasOwn);
        const steps = async () => {
          const said: unknown[] = [];
          for (const user of [own.hr, own.manager, own.accountant, own.admin]) {
            for (const step of [
              () => sendBack(own, january, user), () => as(own, () => payroll.approve(user, january, { expectedNetTotal: '1', reviewedAt: new Date().toISOString() })),
              () => as(own, () => payroll.review(user, january, { calculation: null, confirmed: [] })), () => calculate(own, january, user), () => check(own, january, user),
            ]) said.push(await step().then(alike, (error: HttpException) => refusedWith(Promise.reject(error))));
          }
          return said;
        };
        const approved = await steps();
        expect(approved[0]).toMatchObject({ status: 403, code: 'PAY_HIDDEN' });
        // The steps lead to no such state, and it would tell nothing either.
        await prisma.payrollRun.update({ where: { id: january }, data: { status: 'REVIEW' } });
        const inReview = await steps();
        expect(inReview[0]).toMatchObject({ status: 403, code: 'PAY_HIDDEN' });
        answers.push([approved, inReview]);
      }
      expect(answers[1]).toEqual(answers[0]);
    });

    it('while no pay in the run is hidden, others hear only that the Owner decides', async () => {
      const { own, farid, january } = await withRest(true);
      await hide(own, farid, false);
      expect(await outcome(sendBack(own, january, own.hr))).toBe('403 OWNER_ONLY');
      await prisma.payrollRun.update({ where: { id: january }, data: { status: 'REVIEW' } });
      for (const user of [own.hr, own.manager]) {
        expect(await refusedWith(sendBack(own, january, user))).toEqual({ status: 409, code: 'OWNER_DECIDES', message: 'Only the Owner can send this run back now.', details: undefined });
      }
      expect(await outcome(sendBack(own, january))).toBe('409 LATER_RUN_USES_IT');
    });

    it('of an own run waits for an own run, and so does PF that was missed in one', async () => {
      const { own, farid } = await two();
      await hide(own, farid);
      // Said no to what was proposed, so nobody is asked again.
      await prisma.hrPfCover.updateMany({ where: { employeeId: farid }, data: { cover: 'OUT', proposed: 'PF_AND_PENSION' } });
      // Half of 40,000 is taken, and 1,000 are left.
      await type(own, farid, 'DEDUCTION', '21000', { componentId: own.damage, user: own.owner });
      const ownRun = await runOf(own, JANUARY, true);
      expect(await read(own, ownRun)).toMatchObject({ netTotal: '20000.00' });
      await finish(own, ownRun);
      await prisma.hrPfCover.updateMany({ where: { employeeId: farid }, data: { cover: 'PF_AND_PENSION' } });
      at('2027-03-02');
      const missed = (user: RequestUser) => outcome(type(own, farid, 'PF_MISSED', '', { user, month: FEBRUARY, amount: undefined, missedMonth: JANUARY, paidBy: 'COMPANY', consentReference: null }));
      const [{ missedPf }] = await typedFor(own, own.owner, FEBRUARY, true);
      expect(missedPf).toEqual([{ month: JANUARY, employee: '3000.00', company: '3125.00' }]);
      expect(await missed(own.owner)).toBe('done');

      await hide(own, farid, false);
      const ofFarid = (await typedFor(own, own.hr, FEBRUARY)).find(({ employee }) => employee.id === farid)!;
      expect([ofFarid.missedPf, ofFarid.inputs]).toEqual([[], []]);
      expect([await missed(own.hr), await missed(own.owner)]).toEqual(['400 missedMonth', '400 missedMonth']);
      const february = await runOf(own, FEBRUARY);
      expect((await read(own, february, own.hr)).payslips.find(({ employeeId }) => employeeId === farid)).toMatchObject({ net: '37000.00', lines: [{ name: 'Basic pay' }, { name: 'PF' }] });
      // Hidden again, both are there again: 40,000 less PF 3,000 and the rest of 1,000.
      await hide(own, farid);
      expect(await read(own, await runOf(own, FEBRUARY, true))).toMatchObject({ netTotal: '36000.00' });
    });
  });

  it('PF of a month of HR that an own run has taken is not taken once more', async () => {
    const { own, farid } = await two();
    // Said no to what was proposed, so nobody is asked again.
    await prisma.hrPfCover.updateMany({ where: { employeeId: farid }, data: { cover: 'OUT', proposed: 'PF_AND_PENSION' } });
    await finish(own, await runOf(own));
    await prisma.hrPfCover.updateMany({ where: { employeeId: farid }, data: { cover: 'PF_AND_PENSION' } });
    at('2027-03-02');
    const missedIn = async (user: RequestUser, month: string, ownerOnly = false) => (await typedFor(own, user, month, ownerOnly)).find(({ employee }) => employee.id === farid)!.missedPf;
    const missed = (user: RequestUser, month: string) => outcome(type(own, farid, 'PF_MISSED', '', { user, month, amount: undefined, missedMonth: JANUARY, paidBy: 'COMPANY', consentReference: null }));
    const january = { month: JANUARY, employee: '3000.00', company: '3125.00' };
    expect(await missedIn(own.hr, FEBRUARY)).toEqual([january]);
    await hide(own, farid);
    expect(await missedIn(own.owner, FEBRUARY, true)).toEqual([january]);
    expect(await missed(own.owner, FEBRUARY)).toBe('done');
    await finish(own, await runOf(own, FEBRUARY, true));
    await hide(own, farid, false);
    expect(await missedIn(own.hr, MARCH)).toEqual([]);
    expect(await missed(own.hr, MARCH)).toBe('400 missedMonth');
  });

  it('an account that was changed between the two reviews of a month is new in the next own run', async () => {
    const { own, farid } = await two();
    await hide(own, farid);
    await finish(own, await runOf(own, JANUARY, true));
    at('2027-02-03');
    await prisma.hrBankAccount.create({ data: { companyId: own.companyId, employeeId: farid, way: 'UPI', validFrom: parseDay('2027-02-03'), upiId: 'other@bank', applied: true, enteredAt: new Date() } });
    at('2027-02-04');
    await finish(own, await runOf(own));
    at('2027-03-02');
    const { lookAt } = await check(own, await runOf(own, FEBRUARY, true));
    expect(lookAt.map(({ code, name, text }) => [code, name, text])).toEqual([['NEW_BANK', 'Farid', 'A new UPI ID counts since 3 February 2027.']]);
    const february = await runOf(own, FEBRUARY);
    for (const user of [own.hr, own.owner]) expect(await check(own, february, user)).toMatchObject({ lookAt: [], comparedWith: JANUARY });
  });

  describe('what is typed', () => {
    it('for a hidden person counts in the own run, and only the Owner ever reads of it', async () => {
      const { own, asha, farid } = await two();
      const before = await type(own, farid, 'EARNING', '700', { componentId: own.bonus });
      await hide(own, farid);
      const order = await type(own, farid, 'COURT_ORDER', '4321', { user: own.owner });
      await type(own, asha, 'UNPAID_DAYS', '1');
      expect([await namesIn(own, own.owner), await namesIn(own, own.hr), await namesIn(own, own.owner, JANUARY, true)]).toEqual([['Asha'], ['Asha'], ['Farid']]);
      for (const user of [own.hr, own.admin, { ...own.owner, supportSessionId: 's' }]) expect(await outcome(typedFor(own, user, JANUARY, true))).toBe('403 OWNER_ONLY');
      expect(await outcome(type(own, farid, 'INCOME_TAX', '5'))).toBe('403 PAY_HIDDEN');
      expect(await read(own, await runOf(own, JANUARY, true))).toMatchObject({ netTotal: '33379.00' });

      // The log of the company says of it only whom it is about.
      const audit = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_INPUT' }, orderBy: { createdAt: 'asc' }, select: { entityId: true, newValues: true } });
      expect(audit).toEqual([
        { entityId: before.id, newValues: { event: 'PAY_INPUT_ADDED', kind: 'EARNING', month: JANUARY } }, { entityId: farid, newValues: { event: 'PAY_INPUT_ADDED' } },
        { entityId: expect.any(String), newValues: { event: 'PAY_INPUT_ADDED', kind: 'UNPAID_DAYS', month: JANUARY } },
      ]);
      // Without the ids, which can hold such digits by chance.
      const told = async (user: RequestUser) => JSON.stringify((await story(own, user, { kind: 'pay' })).map(({ action, changes }) => [action, changes]));
      expect([await told(own.hr), await told(own.owner)]).toEqual([expect.not.stringMatching(/4321|700\.00/), expect.stringMatching(/4321/)]);
      await as(own, () => inputs.takeOut(own.owner, order.id));
      await hide(own, farid, false);
      // Shown again, the line of HR is there, and those of the Owner are not.
      expect(await told(own.hr)).toMatch(/700\.00/);
      expect(await told(own.hr)).not.toMatch(/4321/);
      expect(await told(own.owner)).toMatch(/4321/);
    });

    it('and goes with the start says of each person who reads it', async () => {
      const { own, asha, farid } = await two();
      await hide(own, farid);
      await type(own, farid, 'EARNING', '5000', { componentId: own.bonus, user: own.owner });
      await type(own, asha, 'EARNING', '300', { componentId: own.bonus });
      const { version } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
      await as(own, () => setup.takeBackStart(own.owner, false, version));
      const lines = await prisma.hrHistory.findMany({ where: { companyId: own.companyId, action: 'PAY_INPUT_TAKEN_OUT' }, select: { employeeId: true, ownerOnly: true } });
      expect(Object.fromEntries(lines.map(({ employeeId, ownerOnly }) => [employeeId, ownerOnly]))).toEqual({ [farid]: true, [asha]: false });
      await hide(own, farid, false);
      expect(JSON.stringify(await story(own, own.hr))).not.toContain('5000.00');
    });
  });

  it('the start stays while an own run is finished, and says which one it is', async () => {
    const { own, farid } = await two();
    await hide(own, farid);
    await finish(own, await runOf(own, JANUARY, true));
    const { version } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
    expect(await refusedWith(as(own, () => setup.takeBackStart(own.owner, false, version)))).toMatchObject({
      status: 409, code: 'RUN_NOT_DRAFT', message: 'Your own run for January 2027 is no longer a draft, so the start stays. Send it back to draft first.',
    });
    expect(await refusedWith(as(own, () => setup.takeBackStart(own.hr, false, version)))).toMatchObject({ status: 403, code: 'OWNER_ONLY', details: undefined });
  });

  it('nobody is asked about PF and ESI of a month that a finished run holds for them', async () => {
    const { own, asha, farid } = await two();
    await hide(own, farid);
    await finish(own, await runOf(own, JANUARY, true));
    await prisma.hrEsiCover.deleteMany({ where: { employeeId: { in: [asha, farid] } } });
    expect(await askedAbout(own, own.owner)).toEqual([JANUARY, [['Asha', JANUARY], ['Farid', FEBRUARY]]]);
    expect(await askedAbout(own, own.hr)).toEqual([JANUARY, [['Asha', JANUARY]]]);
  });

  it('and the Owner is asked about a month that only the own draft can still take', async () => {
    const { own, farid } = await two();
    await hide(own, farid);
    await runOf(own, JANUARY, true);
    await finish(own, await runOf(own));
    await hide(own, farid, false);
    await prisma.hrEsiCover.deleteMany({ where: { employeeId: farid } });
    expect(await askedAbout(own, own.owner)).toEqual([FEBRUARY, [['Farid', JANUARY]]]);
    // As it would be without that draft.
    expect(await askedAbout(own, own.hr)).toEqual([FEBRUARY, [['Farid', FEBRUARY]]]);
  });

  describe('at the same moment', () => {
    const FIVE_TIMES = [1, 2, 3, 4, 5];
    const both = (...works: (() => Promise<unknown>)[]) => Promise.all(works.map((work) => outcome(work())));

    it('somebody is hidden or shown while both runs are calculated: afterwards one of them pays him', async () => {
      const { own, farid } = await two();
      const gita = await paid(own, 'Gita', 40_000, { esi: 'OUT' });
      await hide(own, gita);
      const [ofHr, ownRun] = [await runOf(own), await runOf(own, JANUARY, true)];
      for (const round of FIVE_TIMES) {
        const hidden = round % 2 === 1;
        expect([round, await both(() => hide(own, farid, hidden), () => calculate(own, ofHr), () => calculate(own, ownRun))]).toEqual([round, ['done', 'done', 'done']]);
        await calculate(own, ofHr);
        await calculate(own, ownRun);
        expect([round, Object.keys(netOf(await read(own, ofHr))).sort(), Object.keys(netOf(await read(own, ownRun))).sort()]).toEqual([round, hidden ? ['Asha'] : ['Asha', 'Farid'], hidden ? ['Farid', 'Gita'] : ['Gita']]);
      }
    });

    it('somebody is shown while the own run is sent for review: it holds him, or it is out of date', async () => {
      const { own, farid } = await two();
      await hide(own, farid);
      const ownRun = await runOf(own, JANUARY, true);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, ownRun);
        const send = () => as(own, () => payroll.review(own.owner, ownRun, { calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) }));
        const answers = await both(send, () => hide(own, farid, false));
        expect([round, [['done', 'done'], ['409 RUN_OUT_OF_DATE', 'done']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] === 'done') await sendBack(own, ownRun);
        await hide(own, farid);
        await calculate(own, ownRun);
      }
    });

    it('somebody is hidden while the own run is sent for review: he is in it, in the payroll, or not hidden', async () => {
      const { own, farid } = await two();
      await hide(own, await paid(own, 'Gita', 40_000, { esi: 'OUT' }));
      const ownRun = await runOf(own, JANUARY, true);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, ownRun);
        const send = () => as(own, () => payroll.review(own.owner, ownRun, { calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) }));
        const answers = await both(send, () => hide(own, farid));
        expect([round, [['done', '409 OWNERS_RUN_FINISHED'], ['409 RUN_OUT_OF_DATE', 'done']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] === 'done') await sendBack(own, ownRun);
        else await hide(own, farid, false);
        await calculate(own, ownRun);
      }
    });

    it('somebody is shown twice, or while the own run is calculated: one payslip keeps the place', async () => {
      const { own, farid } = await two();
      await hide(own, await paid(own, 'Gita', 40_000, { esi: 'OUT' }));
      await hide(own, farid);
      await finish(own, await runOf(own));
      const { id: ownRun } = await create(own, JANUARY, true);
      for (const round of FIVE_TIMES) {
        expect([round, await both(() => hide(own, farid, false), () => hide(own, farid, false), () => calculate(own, ownRun))]).toEqual([round, ['done', 'done', 'done']]);
        expect([round, await prisma.payslip.count({ where: { runId: ownRun, employeeId: farid } })]).toEqual([round, 1]);
        expect([round, (await calculate(own, ownRun)).netTotal]).toEqual([round, '74000.00']);
        await hide(own, farid);
        await prisma.payslip.deleteMany({ where: { runId: ownRun, employeeId: farid } });
      }
    });

    it('somebody is shown while the payroll is sent for review: it is out of date, or the own run keeps the place', async () => {
      const { own, farid } = await two();
      await hide(own, await paid(own, 'Gita', 40_000, { esi: 'OUT' }));
      const ownRun = await runOf(own, JANUARY, true);
      await hide(own, farid);
      const ofHr = await runOf(own);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, ofHr);
        const send = () => as(own, () => payroll.review(own.hr, ofHr, { calculation, confirmed: lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash })) }));
        const answers = await both(send, () => hide(own, farid, false));
        const places = await prisma.payslip.count({ where: { runId: ownRun, employeeId: farid } });
        expect([round, [[['done', 'done'], 1], [['409 RUN_OUT_OF_DATE', 'done'], 0]]]).toEqual([round, expect.arrayContaining([[answers, places]])]);
        if (answers[0] === 'done') await sendBack(own, ofHr);
        await hide(own, farid);
        await prisma.payslip.deleteMany({ where: { runId: ownRun, employeeId: farid } });
      }
    });

    it('the own run of a month is made once', async () => {
      const { own, farid } = await two();
      await hide(own, farid);
      for (const round of FIVE_TIMES) {
        expect([round, (await both(() => create(own, JANUARY, true), () => create(own, JANUARY, true))).sort()]).toEqual([round, ['409 DUPLICATE_RECORD', 'done']]);
        await prisma.payrollRun.deleteMany({ where: { companyId: own.companyId } });
      }
    });
  });

  it('200 people take as many queries as 3', async () => {
    const own = await payCompany();
    const { companyId } = own;
    const crowd = async (count: number) => {
      const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, shopId: own.shopId, employeeCode: `C-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04'), payHiddenAt: new Date() }));
      await prisma.employee.createMany({ data: staff });
      const day = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: own.basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, createdAt: day, effectiveFrom: day })) });
      const decided = staff.map(({ id }) => ({ companyId, employeeId: id, month: monthStart(JANUARY), enteredById: own.owner.id, enteredAt: new Date() }));
      await prisma.hrPfCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'PF_AND_PENSION' as const, employeeOn: 'CEILING' as const, employerOn: 'CEILING' as const })) });
      await prisma.hrEsiCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'IN' as const })) });
      await freeFromTax(prisma, companyId, ...staff.map(({ id }) => id));
    };
    await crowd(3);
    const runId = await runOf(own, JANUARY, true);
    const measure = async () => {
      const [counts, seconds]: number[][] = [[], []];
      for (const work of [() => check(own, runId), () => review(own, runId), () => read(own, runId), () => typedFor(own, own.owner, JANUARY, true), () => as(own, () => covers.list(own.owner, {})), () => sendBack(own, runId)]) {
        const start = performance.now();
        counts.push(await queries.of(work));
        seconds.push((performance.now() - start) / 1000);
      }
      return { counts, seconds };
    };
    // The time zone of the company is kept for a while, so whoever reads first asks once more.
    await measure();
    const few = await measure();
    await crowd(197);
    await calculate(own, runId);
    await measure();
    const many = await measure();
    expect((await read(own, runId)).netTotal).toBe('3141000.00');
    expect(many.counts).toEqual(few.counts);
    expect(many.seconds[0]).toBeLessThan(5);
    expect(many.seconds[2]).toBeLessThan(2);
  });
});

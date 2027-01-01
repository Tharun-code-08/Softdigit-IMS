import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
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
import { HrSettingsService } from '../src/modules/hr-settings/hr-settings.service';
import { dueBooksStub } from '../src/modules/payroll/dues/due-books.testing';
import { DuesService } from '../src/modules/payroll/dues/dues.service';
import { HiddenPayService } from '../src/modules/payroll/hidden-pay.service';
import type { fullRun } from '../src/modules/payroll/month/full-run';
import { loadRun } from '../src/modules/payroll/month/month.loader';
import { personRun } from '../src/modules/payroll/month/person-run';
import type { NewPayInputDto } from '../src/modules/payroll/month/pay-inputs.dto';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { isNumberKind } from '../src/modules/payroll/month/typed-inputs';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { monthOf } from '../src/modules/payroll/month-pay';
import { monthsLater, monthStart, monthText } from '../src/modules/payroll/pay-months';
import { PayslipsService } from '../src/modules/payroll/payslips/payslips.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import type { Printed } from '../src/modules/payroll/run/printed';
import type { RunCheckDto } from '../src/modules/payroll/run/run-check.dto';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { CoversService } from '../src/modules/payroll/statutory/covers.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, sendForReview, setCovers, startedFrom } from './helpers/pay-ready';

/** The check, the review and the approval of a run of the new payroll on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('A run of the new payroll from the draft to the yes (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  let settings: HrSettingsService;
  let covers: CoversService;
  let setup: PaySetupService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(180_000);

  const [DECEMBER, JANUARY, FEBRUARY] = ['2026-12', '2027-01', '2027-02'];
  type FullRun = Awaited<ReturnType<typeof fullRun>>;
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; basic: string; pf: string; damage: string };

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
    // The switches are those of the database.
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    inputs = new PayInputsService(prisma, audit, office);
    hiddenPay = new HiddenPayService(prisma, payroll, office, audit);
    history = new HrHistoryService(prisma, office);
    settings = new HrSettingsService(prisma, audit, office);
    covers = new CoversService(prisma, audit, office);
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
    const { id, email } = await prisma.user.create({ data: { name, email: `pr-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
  }
  /** Registered for PF and ESI since October 2026. The new payroll makes the runs from January 2027 on. */
  async function payCompany(): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PR${tag}${++seq}`, companyName: `Run ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    const accountant = await login(companyId, 'Kavin', RoleName.ACCOUNTANT, { permissions: ['employee:read', 'payroll:read'] });
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `PR-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pr-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic, pf } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id });
    await startedFrom(prisma, companyId, JANUARY);
    const { id: damage } = await prisma.salaryComponent.create({ data: { companyId, code: 'DAMAGE', name: 'Damage', type: 'DEDUCTION', kind: 'DAMAGE' } });
    return { companyId, shopId, owner, hr, accountant, basic: basic.id, pf: pf.id, damage };
  }

  /** Pay as somebody typed it on the first of 2026, straight into the table. */
  const payLine = ({ companyId }: Own, employeeId: string, componentId: string, amount: number, more: Partial<Prisma.EmployeeSalaryStructureLineUncheckedCreateInput> = {}) =>
    prisma.employeeSalaryStructureLine.create({
      data: { companyId, employeeId, componentId, amount, payType: 'MONTHLY', typedOn: parseDay('2026-01-01'), createdAt: parseDay('2026-01-01'), effectiveFrom: parseDay('2026-01-01'), ...more },
    });
  type Person = { more?: Partial<Prisma.EmployeeUncheckedCreateInput>; upiId?: string | null; isFree?: boolean };
  /** Somebody who has worked here for years, is in PF and ESI and free from professional tax, and is paid to a UPI ID. */
  async function paid(of: Own, name: string, amount: number, { more, upiId = `${name.toLowerCase()}@bank`, isFree = true }: Person = {}): Promise<string> {
    const { companyId, shopId, owner, basic } = of;
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } });
    await payLine(of, employeeId, basic, amount);
    await setCovers(prisma, { companyId, userId: owner.id, employeeId }, JANUARY, { pf: 'PF_AND_PENSION', esi: 'IN' });
    if (isFree) await freeFromTax(prisma, companyId, employeeId);
    if (upiId) await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'UPI', upiId, applied: true, enteredAt: parseDay('2026-01-01') } });
    return employeeId;
  }

  type More = Partial<NewPayInputDto> & { user?: RequestUser };
  const type = (of: Own, employeeId: string, kind: HrPayInputKind, value: string, { user = of.hr, ...more }: More = {}) =>
    as(of, () => inputs.add(user, { employeeId, month: JANUARY, kind, key: randomUUID(), reason: 'As told', ...(isNumberKind(kind) ? { number: value, replaces: null } : { amount: value }), ...more }));
  const takeOut = (of: Own, id: string) => as(of, () => inputs.takeOut(of.hr, id));
  const calculate = (of: Own, runId: string, user = of.hr) => as(of, () => payroll.generate(user, runId));
  /** A new run of a month, calculated. */
  const runOf = async (of: Own, month = JANUARY) => {
    const { id } = await as(of, () => payroll.createRun(of.hr, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)) }));
    await calculate(of, id);
    return id;
  };
  const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
  const check = (of: Own, runId: string, user = of.hr) => as(of, () => payroll.checkRun(user, runId));
  const pointsOf = ({ lookAt }: Pick<RunCheckDto, 'lookAt'>) => lookAt.map(({ code, employeeId, hash }) => ({ code, employeeId, hash }));
  const review = (of: Own, runId: string, user = of.hr) => as(of, () => sendForReview(payroll, user, runId));
  const approve = async (of: Own, runId: string, user = of.owner) => {
    const { netTotal, reviewedAt } = await read(of, runId);
    return as(of, () => payroll.approve(user, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
  };
  const sendBack = (of: Own, runId: string, status?: 'REVIEW' | 'APPROVED', user = of.owner) => as(of, () => payroll.returnToDraft(user, runId, { reason: 'Once more', status }));
  const hide = (of: Own, employeeId: string) => as(of, () => hiddenPay.set(of.owner, employeeId, { hidden: true }));
  const netOf = ({ payslips }: FullRun) => Object.fromEntries(payslips.map(({ employee, net }) => [employee.name, net]));
  /** "NET_CHANGED Asha" for each point. */
  const named = (points: RunCheckDto['lookAt']) => points.map(({ code, name }) => `${code} ${name}`);
  const refusedWith = (work: Promise<unknown>) => work.then(() => { throw new Error('This was not refused'); }, (error: HttpException) => {
    if (!error.getStatus) throw error;
    return { status: error.getStatus(), ...(error.getResponse() as { code?: string; message: string; details?: Record<string, unknown> }) };
  });
  /** Status with the code or the named field of a refusal, or 'done'. */
  const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });
  const approvers = ({ companyId, owner }: Own, value: 'OWNER' | 'HR' | 'OWNER_ALL') => {
    const key = { companyId, key: 'PAYROLL_APPROVAL', validFrom: parseDay('2026-12-01') };
    return prisma.hrCompanyRule.upsert({ where: { companyId_key_validFrom: key }, create: { ...key, value, reason: 'x', setById: owner.id }, update: { value } });
  };

  /** A shop in a town, where last year's pay gives the professional tax. */
  async function townShop({ companyId, owner }: Own): Promise<string> {
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `PR-${tag}-${++seq}`, shopName: 'Town', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pr-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { id: localBodyId } = await prisma.hrLocalBody.create({ data: { companyId, name: 'Madurai', kind: 'TOWN' } });
    const day = parseDay('2026-10-01');
    await prisma.hrLocalBodyRate.create({ data: { companyId, localBodyId, validFrom: day, amounts: [0, 135, 315, 690, 1025, 1250], document: 'Notice', documentDate: day, confirmedById: owner.id, confirmedAt: new Date() } });
    await prisma.hrShopRules.create({ data: { companyId, shopId, state: 'TN', localBodyId } });
    return shopId;
  }
  /** Somebody who pays professional tax and was paid as much in every month of the year before. */
  async function taxed(of: Own, name: string, amount: number, { more, ...person }: Person = {}): Promise<string> {
    const employeeId = await paid(of, name, amount, { ...person, more, isFree: false });
    const before = { firstMonth: monthStart(JANUARY), pay: amount * 9, payWithoutBonus: amount * 9, incomeTax: 0, lastYearPay: amount * 12, version: 1, changedById: of.owner.id, changedAt: new Date() };
    await prisma.hrOpeningTotals.create({ data: { ...before, companyId: of.companyId, employeeId } });
    return employeeId;
  }
  /** What HR has decided about the professional tax for October 2026 to March 2027. */
  const decideTax = ({ companyId, owner }: Own, employeeId: string, choice: Partial<Prisma.HrPtChoiceUncheckedCreateInput>) =>
    prisma.hrPtChoice.create({ data: { companyId, employeeId, halfYear: parseDay('2026-10-01'), enteredById: owner.id, enteredAt: new Date(), ...choice } });

  /** Five people, with a December by the payroll of before that is paid out, and what January brought. Chitra works in Chennai, and Devi joined in November. */
  async function five() {
    const own = await payCompany();
    const more = { shopId: await townShop(own) };
    const [asha, bala, chitra] = [await taxed(own, 'Asha', 18_000, { more }), await taxed(own, 'Bala', 9_500, { more }), await taxed(own, 'Chitra', 9_500)];
    const [devi, esha] = [await paid(own, 'Devi', 18_000, { upiId: null, isFree: false, more: { ...more, joiningDate: parseDay('2026-11-18') } }), await taxed(own, 'Esha', 18_000, { more })];
    await decideTax(own, chitra, { amount: 930, proposed: 930 });
    await decideTax(own, devi, { amount: 0, reason: 'Paid by the shop before' });
    await payLine(own, asha, own.pf, 1_800, { endedOn: parseDay('2026-12-31'), endedAt: parseDay('2026-12-20'), effectiveTo: parseDay('2026-12-31'), supersededAt: parseDay('2026-12-20'), endReason: 'REMOVED' });
    at('2027-01-03');
    const { id: december } = await as(own, () => payroll.createRun(own.hr, { periodYear: 2026, periodMonth: 12 }));
    await calculate(own, december);
    await as(own, () => payroll.review(own.hr, december, { confirmedEmployeeIds: [] }));
    at('2027-02-02');
    await type(own, asha, 'DEDUCTION', '6000', { componentId: own.damage });
    await type(own, esha, 'UNPAID_DAYS', '31');
    return { own, asha, bala, chitra, devi, esha, december };
  }

  it('running the migration again changes nothing', async () => {
    const own = await payCompany();
    await paid(own, 'Asha', 18_000);
    await review(own, await runOf(own));
    const rows = async () => ({
      payslips: await prisma.payslip.findMany({ where: { companyId: own.companyId } }), law: await prisma.hrLawValue.findMany({ where: { key: 'PAY_DAY' } }),
    });
    const before = await rows();
    const sql = readFileSync(join(__dirname, '../prisma/migrations/20270724070000_hr_pay_run/migration.sql'), 'utf8');
    await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    expect(await rows()).toEqual(before);
    expect(before.law).toMatchObject([{ state: 'TN', value: { latest: 5 } }]);
    expect(before.payslips[0].printed).not.toBeNull();
  });

  describe('two months of five people', () => {
    it('January goes to review with every point confirmed as it is now, and is frozen there', async () => {
      const { own, asha, bala, devi } = await five();
      const january = await runOf(own);
      const draft = await read(own, january, own.hr);
      expect(netOf(draft)).toEqual({ Asha: '9000.00', Bala: '7598.00', Chitra: '7358.00', Devi: '15705.00', Esha: '0.00' });
      expect(draft).toMatchObject({ grossTotal: '55000.00', deductionsTotal: '15339.00', netTotal: '39661.00', actions: ['generate', 'review'], payDue: '2027-02-05', cannotApprove: null, reviewedAt: null });
      expect(draft.payslips.find(({ employeeId }) => employeeId === asha)).toMatchObject({
        lastMonthNet: '16200.00', facts: null,
        causes: ['Damage ₹5,455, not in December 2026', 'PF ₹2,160, not in December 2026', 'PF ₹1,800, only in December 2026', 'Professional tax ₹1,250, not in December 2026', 'ESI ₹135, not in December 2026'],
      });

      const first = await check(own, january);
      expect(named(first.lookAt)).toEqual(['NET_CHANGED Asha', 'NET_CHANGED Bala', 'NET_CHANGED Chitra', 'NET_CHANGED Devi', 'NO_BANK Devi', 'NET_CHANGED Esha']);
      expect(first).toMatchObject({ mustFix: [], upToDate: true, comparedWith: DECEMBER, unread: 0, salaryChanged: [], since: expect.stringMatching(/^2027-01-03/), reviewedAt: null, calculation: draft.calculation });
      const [calculation, confirmed] = [first.calculation, pointsOf(first)];
      const send = (more: object) => as(own, () => payroll.review(own.hr, january, { calculation, confirmed, ...more }));
      const missing = await refusedWith(send({ confirmed: confirmed.slice(1) }));
      expect(missing).toMatchObject({ status: 409, code: 'FINDINGS_CHANGED', details: { check: first } });
      // An older page.
      expect(await refusedWith(as(own, () => payroll.review(own.hr, january)))).toMatchObject({ code: 'FINDINGS_CHANGED', details: { check: first } });

      const { id: bonus } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'BONUS', name: 'Bonus', kind: 'BONUS', wageGroup: 'ALLOWANCE' } });
      const { id: small } = await type(own, bala, 'EARNING', '500', { componentId: bonus });
      expect(await outcome(send({}))).toBe('409 RUN_OUT_OF_DATE');
      await calculate(own, january);
      expect(await outcome(send({}))).toBe('409 RUN_CHANGED');
      const second = await check(own, january);
      // 8,098 is still more than a tenth less than 9,500, so the yes was about another amount.
      expect(named(second.lookAt)).toEqual(named(first.lookAt));
      expect(await outcome(send({ calculation: second.calculation }))).toBe('409 FINDINGS_CHANGED');
      await takeOut(own, small);
      const { id: big } = await type(own, bala, 'EARNING', '1000', { componentId: bonus });
      await calculate(own, january);
      expect(named((await check(own, january)).lookAt)).not.toContain('NET_CHANGED Bala');
      await takeOut(own, big);
      await calculate(own, january);

      // The same payslips again need no other yes.
      expect(await send({})).toMatchObject({ status: 'REVIEW', reviewedById: own.hr.id, employeeCount: 5 });
      const stored = await prisma.payslip.findMany({ where: { runId: january }, include: { employee: { select: { name: true } } } });
      const printed = Object.fromEntries(stored.map(({ employee, printed: facts }) => [employee.name, facts as Printed]));
      expect(printed.Asha).toMatchObject({
        company: expect.stringContaining('Run'), name: 'Asha', shop: 'Town', joined: '2024-03-04', lastDay: null, days: { month: 31, employed: 31, unpaid: '0', hours: null },
        rates: [{ name: 'Basic pay', amount: '18000.00', per: 'MONTH' }], account: { way: 'UPI', ending: null }, leave: null,
      });
      expect([printed.Devi.account, printed.Esha.days!.unpaid]).toEqual([null, '31']);
      expect(await prisma.hrOwed.findMany({ where: { companyId: own.companyId } })).toMatchObject([
        { employeeId: asha, kind: 'OTHER', month: monthStart(JANUARY), componentId: own.damage, amount: new Prisma.Decimal(545), runId: january },
      ]);

      const inReview = await read(own, january, own.hr);
      expect(inReview).toMatchObject({ status: 'REVIEW', outOfDate: false, calculation, netTotal: '39661.00', actions: ['return'], cannotApprove: 'Only the Owner approves payroll here.' });
      expect(await check(own, january)).toEqual({ ...first, reviewedAt: inReview.reviewedAt!.toISOString() });
      const byOwner = await read(own, january);
      expect(byOwner).toMatchObject({ actions: ['approve', 'return'], cannotApprove: null });
      expect(byOwner.employer!.pfAdmin).toBe('500.00');
      await approve(own, january);
      expect(await read(own, january)).toMatchObject({ status: 'APPROVED', outOfDate: false, actions: ['return', 'release'], employer: byOwner.employer, notCalculated: [], payGaps: [] });
      expect(await refusedWith(check(own, january))).toMatchObject({ status: 409, code: 'RUN_STATUS_CHANGED', message: 'This run is approved, so there is nothing to check any more.' });

      const story = (await as(own, () => history.list(own.hr, { kind: 'run', take: 100 }))).data.filter(({ runId }) => runId === january).reverse();
      expect(story.map(({ action, changes }) => [action, ...changes.map(({ field, to }) => `${field} ${to}`)])).toEqual([
        ['RUN_REVIEW', `period ${JANUARY}`, 'netTotal 39661.00', 'pointsConfirmed 6'], ['RUN_APPROVED', `period ${JANUARY}`, 'netTotal 39661.00'],
      ]);
      // A later change of the record does not change what was sent.
      const other = await prisma.shop.create({ data: { companyId: own.companyId, shopNumber: `PR-${tag}-${++seq}`, shopName: 'Second', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pr-${tag.toLowerCase()}-${seq}@e2e.local` } });
      await prisma.employee.update({ where: { id: devi }, data: { name: 'Devi Rao', shopId: other.id } });
      expect((await read(own, january)).payslips.find(({ employeeId }) => employeeId === devi)).toMatchObject({ employee: { name: 'Devi' }, facts: { shop: 'Town', days: { employed: 31 } } });
    });

    it('February takes what January left over, and January goes back only after February', async () => {
      const { own, asha } = await five();
      const january = await runOf(own);
      const before = await read(own, january);
      await review(own, january);
      await approve(own, january);
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      const run = await read(own, february);
      // Only Esha still owes professional tax: in January she had no pay.
      expect(netOf(run)).toEqual({ Asha: '15160.00', Bala: '8288.00', Chitra: '8288.00', Devi: '15705.00', Esha: '14455.00' });
      expect(run.netTotal).toBe('61896.00');
      expect(run.payslips.find(({ employeeId }) => employeeId === asha)).toMatchObject({ lastMonthNet: '9000.00', causes: ['Damage ₹4,910 less', 'Professional tax ₹1,250, only in January 2027'] });
      expect(named((await check(own, february)).lookAt)).toEqual(['NET_CHANGED Asha', 'NET_CHANGED Chitra', 'NO_BANK Devi', 'NET_CHANGED Esha']);
      await review(own, february);
      expect(await read(own, january)).toMatchObject({ status: 'APPROVED', netTotal: '39661.00' });

      expect(await outcome(sendBack(own, january, 'APPROVED', own.hr))).toBe('403 OWNER_ONLY');
      expect(await outcome(sendBack(own, january, 'REVIEW', own.hr))).toBe('409 RUN_STATUS_CHANGED');
      expect(await refusedWith(sendBack(own, january, 'APPROVED'))).toMatchObject({
        status: 409, code: 'LATER_RUN_USES_IT', details: { run: { id: february, month: FEBRUARY, ownerOnly: false } },
        message: 'The run for February 2027 already stands on this one: it takes what was left over here, or PF that was missed. Send that run back first.',
      });
      await sendBack(own, february, 'REVIEW', own.hr);
      expect(await read(own, february)).toMatchObject({ status: 'DRAFT', outOfDate: false, returnReason: 'Once more' });
      await sendBack(own, january, 'APPROVED');
      expect(await prisma.hrOwed.count({ where: { companyId: own.companyId } })).toBe(0);
      expect(await prisma.payslip.count({ where: { companyId: own.companyId, NOT: { printed: { equals: Prisma.DbNull } } } })).toBe(0);
      expect(await read(own, february)).toMatchObject({ outOfDate: true });
      expect(await read(own, january)).toMatchObject({ status: 'DRAFT', outOfDate: false, calculation: before.calculation });
      await calculate(own, january);
      expect((await read(own, january)).calculation).toBe(before.calculation);
    });

    it('a month also stands on an earlier one when it makes up for its PF', async () => {
      const own = await payCompany();
      const kiran = await paid(own, 'Kiran', 18_000);
      // HR has said no to what was proposed, so nobody is asked again.
      await prisma.hrPfCover.updateMany({ where: { employeeId: kiran }, data: { cover: 'OUT', proposed: 'PF_AND_PENSION' } });
      await prisma.hrEsiCover.updateMany({ where: { employeeId: kiran }, data: { cover: 'OUT', proposed: 'IN' } });
      const january = await runOf(own);
      await review(own, january);
      await prisma.hrPfCover.updateMany({ where: { employeeId: kiran }, data: { cover: 'PF_AND_PENSION' } });
      at('2027-03-02');
      await as(own, () => inputs.add(own.hr, { employeeId: kiran, month: FEBRUARY, kind: 'PF_MISSED', missedMonth: JANUARY, paidBy: 'COMPANY', consentReference: null, reason: 'Was missed', key: randomUUID() }));
      const february = await runOf(own, FEBRUARY);
      await review(own, february);
      expect(await refusedWith(sendBack(own, january))).toMatchObject({ code: 'LATER_RUN_USES_IT', details: { run: { id: february } } });
      await sendBack(own, february);
      expect(await outcome(sendBack(own, january))).toBe('done');
    });
  });

  describe('what stops a review', () => {
    it('is anybody without a payslip and pay below zero, and each has a place where it is put right', async () => {
      const own = await payCompany();
      const [asha, bala, chitra] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 18_000), await paid(own, 'Chitra', 18_000)];
      await type(own, asha, 'COURT_ORDER', '20000');
      await prisma.employeeSalaryStructureLine.deleteMany({ where: { employeeId: bala } });
      await prisma.hrEsiCover.deleteMany({ where: { employeeId: chitra } });
      const runId = await runOf(own);
      const { mustFix } = await check(own, runId);
      const inputsOf = `/hr/payroll/runs/${JANUARY}?part=Inputs&open=${asha}`;
      expect(mustFix.map(({ code, text, link }) => [code, text, link])).toEqual([
        ['NEGATIVE_NET', '₹4,295 more is taken than there is pay. Change what is typed for this month.', inputsOf],
        ['NO_PAY_LINES', 'No pay is set for January 2027.', `/hr/employees/${bala}?tab=salary`],
        ['NOT_DECIDED', 'Nobody has decided yet whether Chitra is in ESI.', `/hr/employees/${chitra}?tab=salary`],
      ]);
      expect(await refusedWith(review(own, runId))).toMatchObject({ code: 'RUN_NOT_READY', message: 'This run cannot be sent for review yet. 3 points must be put right first.', details: { mustFix } });
      expect((await check(own, runId, own.accountant)).mustFix.map(({ text }) => text)).toContain('Something about Chitra is not decided yet. The Owner and HR see what it is.');
      expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ status: 'DRAFT', reviewedAt: null });
    });

    it('is PF or ESI that can change in the month, until somebody has decided, and never of a month that is finished', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000, { more: { dateOfBirth: parseDay('1969-02-10') } });
      const bala = await paid(own, 'Bala', 18_000);
      at('2027-01-28');
      const asked = async () => [(await as(own, () => covers.list(own.hr, {}))).month, (await as(own, () => setup.get(own.hr))).month];
      expect(await asked()).toEqual([JANUARY, JANUARY]);
      await review(own, await runOf(own));
      expect(await asked()).toEqual([FEBRUARY, FEBRUARY]);

      await prisma.employeeSalaryStructureLine.updateMany({ where: { employeeId: bala }, data: { effectiveTo: parseDay('2027-01-31'), supersededAt: new Date(), endReason: 'REPLACED' } });
      await payLine(own, bala, own.basic, 22_000, { effectiveFrom: parseDay('2027-02-01'), typedOn: parseDay('2027-01-28'), createdAt: new Date() });
      const february = await runOf(own, FEBRUARY);
      const points = async (user = own.hr) => (await check(own, february, user)).mustFix.map(({ code, name, text }) => [code, name, text]);
      const can = (what: string) => `${what} can change in February 2027. Say on the tab Salary what holds.`;
      expect(await points()).toEqual([['NOT_DECIDED', 'Asha', can('PF')], ['NOT_DECIDED', 'Bala', can('ESI')]]);
      const told = (name: string) => ['NOT_DECIDED', name, `Something about ${name} is not decided yet. The Owner and HR see what it is.`];
      expect(await points(own.accountant)).toEqual([told('Asha'), told('Bala')]);
      expect(await outcome(review(own, february))).toBe('409 RUN_NOT_READY');
      const row = { companyId: own.companyId, month: monthStart(FEBRUARY), enteredById: own.owner.id, enteredAt: new Date() };
      await prisma.hrPfCover.create({ data: { ...row, employeeId: asha, cover: 'PF_ONLY', employeeOn: 'CEILING', employerOn: 'CEILING' } });
      await prisma.hrEsiCover.create({ data: { ...row, employeeId: bala, cover: 'UNTIL_PERIOD_END', until: parseDay('2027-03-31'), proposed: 'UNTIL_PERIOD_END' } });
      await calculate(own, february);
      expect(await points()).toEqual([]);
      expect((await check(own, february)).salaryChanged).toEqual([{ id: bala, name: 'Bala' }]);
      expect(await outcome(review(own, february))).toBe('done');
    });

    it('is professional tax that nobody has decided about, and only the Owner and HR read what it is', async () => {
      const own = await payCompany();
      const chitra = await taxed(own, 'Chitra', 9_500);
      const runId = await runOf(own);
      const points = async (user = own.hr) => (await check(own, runId, user)).mustFix.map(({ code, text, link }) => [code, text, link]);
      const salary = `/hr/employees/${chitra}?tab=salary`;
      expect(await points()).toEqual([['PT_NOT_DECIDED', 'Nobody has confirmed the professional tax for October 2026 to March 2027 yet.', salary]]);
      expect(await points(own.accountant)).toEqual([['NOT_DECIDED', 'Something about Chitra is not decided yet. The Owner and HR see what it is.', salary]]);
      await decideTax(own, chitra, { amount: 930, proposed: 930 });
      await calculate(own, runId);
      expect(await points()).toEqual([]);
      expect(await outcome(review(own, runId))).toBe('done');
    });

    it('a draft without payslips has a check, and is not sent', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000, { upiId: null });
      const { id } = await as(own, () => payroll.createRun(own.hr, { periodYear: 2027, periodMonth: 1 }));
      expect(await check(own, id)).toMatchObject({ calculation: null, upToDate: false, mustFix: [], lookAt: [{ code: 'NO_BANK' }] });
      expect(await read(own, id, own.hr)).toMatchObject({ calculation: null, actions: ['generate'] });
      expect(await refusedWith(review(own, id))).toMatchObject({ status: 400, message: 'There are no payslips yet. Calculate first.' });
    });
  });

  it('professional tax that HR moves after the review leaves the run as it was sent, and out of date', async () => {
    const own = await payCompany();
    const asha = await taxed(own, 'Asha', 18_000, { more: { shopId: await townShop(own) } });
    const runId = await runOf(own);
    await review(own, runId);
    expect(await read(own, runId)).toMatchObject({ outOfDate: false, netTotal: '14455.00' });
    await decideTax(own, asha, { notBefore: monthStart(FEBRUARY), reason: 'Little pay' });
    expect(await read(own, runId)).toMatchObject({ status: 'REVIEW', outOfDate: true, netTotal: '14455.00' });
    expect(await check(own, runId)).toMatchObject({ upToDate: false, mustFix: [] });
  });

  describe('what there is to look at', () => {
    it('is an account that the last review did not pay to, two people with one account, and pay that was changed', async () => {
      const { own, asha, bala, chitra } = await five();
      const upi = (employeeId: string, upiId: string) => prisma.hrBankAccount.create({ data: { companyId: own.companyId, employeeId, way: 'UPI', validFrom: parseDay('2027-01-10'), upiId, applied: true, enteredAt: new Date('2027-01-10T06:30:00Z') } });
      await upi(bala, 'Chitra@Bank');
      await prisma.employeeSalaryStructureLine.create({ data: { companyId: own.companyId, employeeId: asha, componentId: own.damage, amount: 1, payType: 'MONTHLY', typedOn: parseDay('2027-01-12'), createdAt: new Date('2027-01-12T06:30:00Z'), effectiveFrom: parseDay('2027-04-01') } });
      const january = await runOf(own);
      const { lookAt, salaryChanged } = await check(own, january);
      const about = (id: string) => lookAt.filter(({ employeeId, code }) => employeeId === id && code !== 'NET_CHANGED').map(({ code, text }) => [code, text]);
      expect(about(bala)).toEqual([['NEW_BANK', 'A new UPI ID counts since 10 January 2027.'], ['SAME_ACCOUNT', 'Has the same UPI ID as Chitra.']]);
      expect(about(chitra)).toEqual([['SAME_ACCOUNT', 'Has the same UPI ID as Bala.']]);
      expect(salaryChanged).toEqual([{ id: asha, name: 'Asha' }]);

      // Whoever does not see bank numbers hears nothing of them, whether they change pay or not.
      const without = { ...own.hr, permissions: RIGHTS.filter((right) => right !== 'employee:private') };
      for (const user of [own.accountant, without]) {
        const codes = (await check(own, january, user)).lookAt.map(({ code }) => code);
        expect(new Set(codes)).toEqual(new Set(['NET_CHANGED']));
      }
      await review(own, january);
      at('2027-03-02');
      expect((await check(own, await runOf(own, FEBRUARY))).lookAt.map(({ code }) => code)).not.toContain('NEW_BANK');
    });

    it('says how many numbers do not open, and goes on', async () => {
      const own = await payCompany();
      const [asha] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 18_000)];
      const broken = { companyId: own.companyId, employeeId: asha, hint: '1111', kekId: 'gone', wrappedKey: 'x', ciphertext: 'x' };
      await prisma.hrBankAccount.create({ data: { ...broken, way: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', applied: true, enteredAt: new Date() } });
      await prisma.employeeSecret.create({ data: { ...broken, kind: 'PAN' } });
      const runId = await runOf(own);
      expect(await check(own, runId)).toMatchObject({ unread: 1, mustFix: [] });
      expect(await check(own, runId, own.accountant)).toMatchObject({ unread: 0 });
      expect(await outcome(review(own, runId))).toBe('done');
    });

    it('compares with nothing while the month before is a draft', async () => {
      const { own } = await five();
      const january = await runOf(own);
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      const seen = await check(own, february);
      expect(seen).toMatchObject({ comparedWith: null, since: expect.stringMatching(/^2027-01-03/) });
      expect(seen.lookAt.map(({ code }) => code)).toEqual(['NO_BANK']);
      expect((await read(own, february)).payslips.map(({ lastMonthNet, causes }) => [lastMonthNet, causes])).toEqual(Array(5).fill([null, []]));
      await review(own, january);
      expect(await check(own, february)).toMatchObject({ comparedWith: JANUARY });
    });

    it('names whoever left before the month when that was entered after the review, and who was not paid in the month before', async () => {
      const { own, asha, bala, devi } = await five();
      const leave = async (id: string, day: string, enteredAt: string) => {
        await prisma.employee.update({ where: { id }, data: { exitDate: parseDay(day), status: 'EXITED' } });
        await prisma.hrLastDay.create({ data: { companyId: own.companyId, employeeId: id, day: parseDay(day), kind: 'RESIGNED', enteredAt: new Date(`${enteredAt}T06:30:00Z`) } });
      };
      await leave(devi, '2026-12-20', '2027-01-10');
      await leave(bala, '2026-12-28', '2026-12-15');
      await paid(own, 'Farid', 18_000);
      const january = await runOf(own);
      const points = async (runId: string) => (await check(own, runId)).lookAt.filter(({ code }) => code === 'LEFT' || code === 'JOINED').map(({ code, name, text }) => [code, name, text]);
      expect(await points(january)).toEqual([
        ['LEFT', 'Devi', 'Last working day: 20 December 2026, entered after the payroll of December 2026 was sent for review. Unused leave, notice pay and gratuity are not in this run: make a leaver run for them.'],
        ['JOINED', 'Farid', 'Works here since 4 March 2024, and was not in the payroll of December 2026.'],
      ]);
      await review(own, january);
      at('2027-02-05');
      await leave(asha, '2027-01-28', '2027-02-05');
      at('2027-03-02');
      expect(await points(await runOf(own, FEBRUARY))).toEqual([
        ['LEFT', 'Asha', 'Last working day: 28 January 2027, entered after the payroll of January 2027 was sent for review. That payslip counts 31 days. Unused leave, notice pay and gratuity are not in this run: make a leaver run for them.'],
      ]);
    });

    it('is somebody who has never checked in by phone, for whoever changes staff', async () => {
      const own = await payCompany();
      const [asha, bala] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 18_000)];
      await prisma.hrShopRules.update({ where: { shopId: own.shopId }, data: { attendanceFrom: parseDay('2026-12-01') } });
      await prisma.hrPersonCheckInRule.create({ data: { companyId: own.companyId, employeeId: bala, validFrom: parseDay('2026-12-01'), way: 'HR_MARKS', outside: false, reason: 'No phone' } });
      const runId = await runOf(own);
      const codes = async (user = own.hr) => named((await check(own, runId, user)).lookAt);
      expect(await codes()).toEqual([]);
      await flags.setEnabled(own.companyId, 'hr-attendance', true);
      expect(await codes()).toEqual(['NEVER_CHECKED_IN Asha']);
      expect(await codes(own.accountant)).toEqual([]);
      const now = new Date();
      await prisma.hrPunch.create({ data: { companyId: own.companyId, employeeId: asha, key: randomUUID(), kind: 'IN', secondsAgo: 0, timeSure: true, phoneTime: now.toISOString(), deviceId: 'one', time: now, receivedAt: now, refused: true, marks: [], place: 'AT_SHOP', shopId: own.shopId, distance: 0, photo: 'NONE' } });
      expect(await codes()).toEqual([]);
    });
  });

  describe('who does what', () => {
    it('only the Owner and HR send a run, and only a signed-in person of the company while the new payroll is on', async () => {
      const [own, other] = [await payCompany(), await payCompany()];
      await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      const { calculation, lookAt } = await check(own, runId);
      const send = (user: RequestUser) => as(own, () => payroll.review(user, runId, { calculation, confirmed: pointsOf({ lookAt }) }));
      const manager = { ...own.accountant, permissions: RIGHTS };
      const without = { ...own.hr, permissions: RIGHTS.filter((right) => right !== 'employee:private') };
      for (const user of [manager, without, { ...manager, role: RoleName.ADMIN }]) {
        expect(await refusedWith(send(user))).toMatchObject({ status: 403, message: 'Only the Owner or HR can send this run for review.' });
        expect((await read(own, runId, user)).actions).toEqual(['generate']);
      }
      for (const mark of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) {
        const user = { ...own.owner, ...mark };
        expect((await read(own, runId, user)).actions).toEqual([]);
        for (const step of [() => send(user), () => as(own, () => payroll.approve(user, runId, { expectedNetTotal: '0' })), () => sendBack(own, runId, undefined, user)]) expect(await outcome(step())).toBe('403');
      }
      for (const step of [() => check(other, runId), () => review(other, runId), () => sendBack(other, runId), () => as(other, () => payroll.approve(other.owner, runId, { expectedNetTotal: '0' }))]) expect(await outcome(step())).toBe('404');

      await flags.setEnabled(own.companyId, 'hr-payroll', false);
      expect(await outcome(send(own.hr))).toBe('409 PAYROLL_PAUSED');
      await flags.setEnabled(own.companyId, 'hr-payroll', true);
      await send(own.hr);
      await flags.setEnabled(own.companyId, 'hr-payroll', false);
      expect(await read(own, runId)).toMatchObject({ status: 'REVIEW', actions: [], outOfDate: false });
      const steps = async () => [await outcome(sendBack(own, runId)), await outcome(as(own, () => payroll.approve(own.owner, runId, { expectedNetTotal: '0' })))];
      expect(await steps()).toEqual(['409 PAYROLL_PAUSED', '409 PAYROLL_PAUSED']);
      // Without the HR role in the company the new payroll is off as well, so nobody approves.
      await flags.setEnabled(own.companyId, 'hr-payroll', true);
      await flags.setEnabled(own.companyId, 'hr-office', false);
      expect(await steps()).toEqual(['409 PAYROLL_PAUSED', '409 PAYROLL_PAUSED']);
    });

    it('HR approves where the Owner allows it, and never a run with the pay of anybody in HR', async () => {
      const own = await payCompany();
      const { companyId } = own;
      const asha = await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      await review(own, runId);
      const why = async (user = own.hr) => (await read(own, runId, user)).cannotApprove;
      const ofMeena = 'Nobody has said which staff record belongs to Meena, so only the Owner can approve this run.';
      const inRun = 'The pay of somebody in HR is in this run, so only the Owner can approve it.';
      for (const value of ['OWNER', 'OWNER_ALL'] as const) {
        await approvers(own, value);
        expect(await why()).toBe('Only the Owner approves payroll here.');
      }
      await approvers(own, 'HR');
      expect(await why()).toBe(ofMeena);
      expect(await refusedWith(approve(own, runId, own.hr))).toMatchObject({ status: 403, code: 'OWNER_ONLY', message: ofMeena });
      const manager = { ...own.accountant, permissions: RIGHTS };
      expect([await why(manager), await why(own.owner)]).toEqual(['Only the Owner and HR approve payroll.', null]);
      expect(await outcome(approve(own, runId, manager))).toBe('403 OWNER_ONLY');

      const place = { userId_companyId: { userId: own.hr.id, companyId } };
      await prisma.companyMembership.update({ where: place, data: { ownEmployeeId: asha } });
      expect(await why()).toBe(inRun);
      await prisma.companyMembership.update({ where: place, data: { ownEmployeeId: null } });
      await prisma.employee.update({ where: { id: asha }, data: { userId: own.hr.id } });
      expect(await why()).toBe(inRun);
      await prisma.employee.update({ where: { id: asha }, data: { userId: null } });
      const app = await prisma.staffLogin.create({ data: { companyId, employeeId: asha, phoneE164: `+9198${String(Date.now()).slice(-8)}`, userId: own.hr.id, expiresAt: new Date(), joinedAt: new Date() } });
      expect(await why()).toBe(inRun);
      await prisma.staffLogin.delete({ where: { id: app.id } });

      // The Owner has said that this person is not in the staff list. That counts once they have joined by the invitation, and not when it was cancelled.
      const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.STAFF } });
      await prisma.userInvitation.create({ data: { email: own.hr.email, roleId, shopId: own.shopId, isHr: true, tokenHash: randomUUID(), invitedById: own.owner.id, expiresAt: new Date(), consumedAt: new Date() } });
      expect(await why()).toBe(ofMeena);
      await prisma.hrHistory.create({ data: { companyId, actorId: own.hr.id, action: 'HR_JOINED', changes: [{ field: 'userId', to: own.hr.id }] } });
      expect(await why()).toBeNull();
      // HR that was taken and given again without an invitation says nothing about a staff record.
      const given = await prisma.hrHistory.create({ data: { companyId, actorId: own.owner.id, action: 'HR_GIVEN', changes: [{ field: 'userId', to: own.hr.id }], createdAt: new Date('2100-01-01') } });
      expect(await why()).toBe(ofMeena);
      await prisma.hrHistory.delete({ where: { id: given.id } });
      // A record with the email of the login never says by itself whose the login is, in the run or not: it can be an old one.
      const former = await prisma.employee.create({ data: { companyId, employeeCode: `E-${randomUUID().slice(0, 8)}`, name: 'Meena', email: own.hr.email } });
      expect(await why()).toBe(ofMeena);
      await prisma.employee.update({ where: { id: asha }, data: { email: own.hr.email.toUpperCase() } });
      expect(await why()).toBe(ofMeena);
      // Beside the one that the login is linked to it counts: somebody left and came back.
      await prisma.employee.update({ where: { id: former.id }, data: { userId: own.hr.id, email: null } });
      expect(await why()).toBe(inRun);
      await prisma.employee.update({ where: { id: asha }, data: { email: null } });
      expect(await why()).toBeNull();
      await prisma.employee.delete({ where: { id: former.id } });
      expect(await why()).toBeNull();
      const ravi = await login(companyId, 'Ravi', RoleName.SALES, { isHr: true });
      expect(await why()).toContain('belongs to Ravi');
      await prisma.companyMembership.update({ where: { userId_companyId: { userId: ravi.id, companyId } }, data: { status: 'SUSPENDED' } });
      expect(await read(own, runId, own.hr)).toMatchObject({ cannotApprove: null, actions: ['approve', 'return'] });
      await approve(own, runId, own.hr);
      expect(await read(own, runId, own.hr)).toMatchObject({ status: 'APPROVED', actions: ['release'], cannotApprove: null });
      expect(await outcome(sendBack(own, runId, 'APPROVED', own.hr))).toBe('403 OWNER_ONLY');
    });

    it('a yes names the total and the review that were shown', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      await review(own, runId);
      const { netTotal, reviewedAt } = await read(own, runId);
      const yes = (expectedNetTotal: string, shownAt?: string) => outcome(as(own, () => payroll.approve(own.owner, runId, { expectedNetTotal, reviewedAt: shownAt })));
      expect(await yes(netTotal!)).toBe('409 RUN_TOTAL_CHANGED');
      expect(await yes('1.00', reviewedAt!.toISOString())).toBe('409 RUN_TOTAL_CHANGED');
      await sendBack(own, runId, 'REVIEW');
      await review(own, runId);
      expect(await yes(netTotal!, reviewedAt!.toISOString())).toBe('409 RUN_TOTAL_CHANGED');
      expect(await outcome(approve(own, runId))).toBe('done');
    });

    it('a raise after the review needs a yes that says so, and the run says whose pay is not in its numbers', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      await review(own, runId);
      expect(await check(own, runId)).toMatchObject({ salaryChanged: [], changedAfterReview: [] });
      at('2027-02-03');
      await as(own, () => payroll.addStructureLine(own.hr, asha, { componentId: own.basic, amount: 20_000, effectiveFrom: '2027-01-01', reason: 'Raise' }));
      const { netTotal, reviewedAt, ...run } = await read(own, runId);
      expect([netTotal, run]).toMatchObject(['15705.00', { status: 'REVIEW', outOfDate: true, asksOutOfDate: true, actions: ['approve', 'return'] }]);
      expect(await check(own, runId)).toMatchObject({ upToDate: false, salaryChanged: [], changedAfterReview: [{ id: asha, name: 'Asha' }] });
      expect(await refusedWith(approve(own, runId))).toMatchObject({ status: 409, code: 'CHANGED_SINCE_REVIEW', message: expect.stringContaining('send the run back to draft and calculate again') });
      expect(await read(own, runId)).toMatchObject({ status: 'REVIEW' });
      expect(await prisma.hrPayment.count({ where: { runId } })).toBe(0);

      const shown = { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() };
      await as(own, () => payroll.approve(own.owner, runId, { ...shown, knowsOutOfDate: true }));
      const story = (await as(own, () => history.list(own.hr, { kind: 'run', take: 100 }))).data.find(({ action }) => action === 'RUN_APPROVED');
      expect(story?.changes.map(({ field, to }) => `${field} ${to}`)).toEqual([`period ${JANUARY}`, 'netTotal 15705.00', 'outOfDate true']);
      // The way that takes the raise in: back to draft, calculated and sent again. Then nobody has to say anything.
      await sendBack(own, runId);
      await calculate(own, runId);
      await review(own, runId);
      expect(await check(own, runId)).toMatchObject({ upToDate: true, changedAfterReview: [] });
      await approve(own, runId);
      expect(await read(own, runId)).toMatchObject({ status: 'APPROVED', netTotal: '17450.00' });
    });

    it('is not paid as a whole, and is not exported before everybody is paid', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      await review(own, runId);
      await approve(own, runId);
      expect(await refusedWith(as(own, () => payroll.pay(own.owner, runId, { expectedNetTotal: '15705.00', paymentReference: 'B-1', paymentDate: '2027-02-02' })))).toMatchObject({
        status: 409, code: 'USE_PAYMENTS', message: 'Who was paid is recorded in the list of payments of this run on the website.',
      });
      expect(await outcome(as(own, () => payroll.exportRun(own.owner, runId)))).toBe('409 RUN_STATUS_CHANGED');
    });
  });

  it('professional tax that HR has moved past the half-year is owed all the same, beside what the pay took', async () => {
    const own = await payCompany();
    const more = { shopId: await townShop(own) };
    const [asha] = [await taxed(own, 'Asha', 18_000, { more }), await taxed(own, 'Bala', 9_500, { more })];
    await decideTax(own, asha, { notBefore: monthStart('2027-04'), reason: 'Asked for it' });
    const dues = new DuesService(prisma, dueBooksStub());
    const half = async () => (await as(own, () => dues.list(own.hr))).find(({ kind }) => kind === 'PROFESSIONAL_TAX');
    const runId = await runOf(own);
    await review(own, runId);
    expect(await half()).toBeUndefined();
    await approve(own, runId);
    // 1,08,000 in half of the year before is 1,250, and 57,000 is 690.
    expect(await half()).toMatchObject({
      id: 'PROFESSIONAL-2026-10', takenBefore: JANUARY, amount: '1940.00', dueOn: '2027-03-31', state: 'OPEN', lines: [{ name: 'Madurai', amount: '690.00' }, { name: 'Madurai, not taken from the pay', amount: '1250.00' }],
    });
  });

  it('professional tax of somebody who leaves is owed by the usual day once no pay can take it any more', async () => {
    const own = await payCompany();
    const more = { shopId: await townShop(own) };
    const dues = new DuesService(prisma, dueBooksStub());
    const half = async () => (await as(own, () => dues.list(own.hr))).find(({ kind }) => kind === 'PROFESSIONAL_TAX');
    // Bala gets nothing for January, which is his last month. The 57,000 of last year give 690.
    const bala = await taxed(own, 'Bala', 9_500, { more: { ...more, status: 'EXITED', exitDate: parseDay('2027-01-31') } });
    await paid(own, 'Devi', 18_000);
    await type(own, bala, 'UNPAID_DAYS', '31');
    const january = await runOf(own);
    await review(own, january);
    expect(await half()).toBeUndefined();
    await approve(own, january);
    expect(await half()).toMatchObject({ amount: '690.00', dueOn: '2027-03-31', state: 'OPEN', lines: [{ name: 'Madurai, not taken from the pay', amount: '690.00', dueOn: '2027-03-31' }] });
  });

  it('professional tax that was moved past the last pay of somebody who leaves before the month of the cut is owed', async () => {
    const own = await payCompany();
    await startedFrom(prisma, own.companyId, '2027-04');
    const asha = await taxed(own, 'Asha', 18_000, { more: { shopId: await townShop(own), status: 'EXITED', exitDate: parseDay('2027-04-20') } });
    await prisma.hrOpeningTotals.update({ where: { employeeId: asha }, data: { firstMonth: monthStart('2027-04'), pay: 0, payWithoutBonus: 0 } });
    await decideTax(own, asha, { halfYear: parseDay('2027-04-01'), notBefore: monthStart('2027-08'), reason: 'Asked for it' });
    const dues = new DuesService(prisma, dueBooksStub());
    at('2027-05-02');
    const april = await runOf(own, '2027-04');
    await review(own, april);
    await approve(own, april);
    // For April to September it is taken from the pay of August, and is due on 30 September.
    expect((await as(own, () => dues.list(own.hr))).find(({ kind }) => kind === 'PROFESSIONAL_TAX')).toMatchObject({
      id: 'PROFESSIONAL-2027-04', amount: '1250.00', dueOn: '2027-09-30', lines: [{ name: 'Madurai, not taken from the pay', amount: '1250.00' }],
    });
  });

  it('professional tax stays in the due while the run that takes it is in review, and waits for pay where there was none', async () => {
    const own = await payCompany();
    const more = { shopId: await townShop(own) };
    const [asha, bala] = [await taxed(own, 'Asha', 18_000, { more }), await taxed(own, 'Bala', 9_500, { more })];
    await decideTax(own, asha, { notBefore: monthStart(FEBRUARY), reason: 'Asked for it' });
    await type(own, bala, 'UNPAID_DAYS', '31');
    const dues = new DuesService(prisma, dueBooksStub());
    const half = async () => (await as(own, () => dues.list(own.hr))).find(({ kind }) => kind === 'PROFESSIONAL_TAX');
    const ofAsha = { name: 'Madurai, not taken from the pay', amount: '1250.00', dueOn: '2027-03-31' };
    const january = await runOf(own);
    await review(own, january);
    await approve(own, january);
    // Bala had a payslip of 0, so nothing is owed for him yet.
    expect(await half()).toMatchObject({ amount: '1250.00', lines: [ofAsha] });

    at('2027-03-02');
    const february = await runOf(own, FEBRUARY);
    await review(own, february);
    expect(await half()).toMatchObject({ amount: '1250.00', lines: [ofAsha] });
    await approve(own, february);
    // The pay of February is due on 5 March, and 15 days later the 690.
    expect(await half()).toMatchObject({
      amount: '1940.00', dueOn: '2027-03-20', lines: [{ name: 'Madurai', amount: '1250.00', dueOn: '2027-03-31' }, { name: 'Madurai, taken with a later pay', amount: '690.00', dueOn: '2027-03-20' }],
    });
    // With January a draft again nobody can say that there was no pay in it: the usual day for both.
    await sendBack(own, january);
    expect(await half()).toMatchObject({ amount: '1940.00', dueOn: '2027-03-31', lines: [{ name: 'Madurai', amount: '1940.00', dueOn: '2027-03-31' }] });
  });

  describe('hidden pay', () => {
    it('is not hidden while the run is in review; after the yes others see no total of it, also once the run was sent back and calculated again', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const boss = await paid(own, 'Boss', 20_000);
      const runId = await runOf(own);
      await review(own, runId);
      expect(await refusedWith(hide(own, boss))).toMatchObject({
        status: 409, code: 'RUN_NOT_FINISHED', details: { periods: [JANUARY] }, message: `This person is in a run that is in review: ${JANUARY}. Send it back to draft or approve it first.`,
      });
      await approve(own, runId);
      const whole = await read(own, runId);
      // 15,705 and 20,000 less 2,400 and 150.
      expect(whole.netTotal).toBe('33155.00');
      await hide(own, boss);
      expect(await read(own, runId)).toMatchObject({ netTotal: '33155.00', employeeCount: 2, employer: whole.employer, hiddenSinceCount: 0, ownerOnlyCount: 0 });

      const told = async () => {
        const answers: string[] = [];
        for (const user of [own.hr, own.accountant]) {
          const [run, list] = [await read(own, runId, user), await as(own, () => payroll.listRuns(user))];
          answers.push(JSON.stringify([run, list, await as(own, () => history.list(user, { kind: 'run', take: 100 }))]));
          if (run.status === 'APPROVED') {
            const none = { grossTotal: null, deductionsTotal: null, netTotal: null, employeeCount: 1, hiddenSinceCount: 1 };
            expect(run).toMatchObject({ ...none, employer: null, ownerOnlyCount: 0, actions: user === own.hr ? ['release'] : [], payslips: [{ employee: { name: 'Asha' }, net: '15705.00' }] });
            expect(list).toMatchObject([{ ...none, method: 'FULL', payDue: '2027-02-05' }]);
          }
        }
        return answers.join();
      };
      const pay = /Boss|33155\.00|17450\.00|20000\.00|38000\.00/;
      expect(await told()).not.toMatch(pay);
      expect(await outcome(sendBack(own, runId, undefined, own.hr))).toBe('403 PAY_HIDDEN');
      await sendBack(own, runId);
      expect(await told()).not.toMatch(pay);
      expect(await calculate(own, runId)).toMatchObject({ created: 1, removed: [], ownerOnlyCount: 0, netTotal: '15705.00' });
      expect(await told()).not.toMatch(pay);
      expect(await read(own, runId, own.hr)).toMatchObject({ netTotal: '15705.00', ownerOnlyCount: 0, outOfDate: false });
      expect((await read(own, runId)).ownerOnlyCount).toBe(1);
    });

    it('HR gives out the payslips it sees, as the review froze them, and a corrected one is the second', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000);
      const boss = await paid(own, 'Boss', 20_000);
      const payslips = new PayslipsService(prisma, new AuditService(prisma), {} as never, { begin: async () => undefined } as never, {} as never);
      const runId = await runOf(own);
      await review(own, runId);
      await approve(own, runId);
      await hide(own, boss);
      const release = (user = own.hr) => as(own, () => payslips.release(user, runId));
      const versions = () => prisma.payslipVersion.findMany({ where: { runId }, orderBy: [{ version: 'asc' }, { employee: { name: 'asc' } }], select: { employeeId: true, version: true, takenBackAt: true, printed: true } });

      expect(await release()).toEqual({ released: 1 });
      expect([(await read(own, runId, own.hr)).actions, (await read(own, runId)).actions]).toEqual([[], ['return', 'release']]);
      expect(await versions()).toMatchObject([{ employeeId: asha, version: 1, takenBackAt: null, printed: { month: JANUARY, employee: { name: 'Asha' }, days: { paid: 31, unpaid: 0 }, rates: [{ name: 'Basic pay', amount: '18000.00' }], net: '15705.00' } }]);
      expect(await release(own.owner)).toEqual({ released: 1 });
      expect((await read(own, runId)).actions).toEqual(['return']);

      await sendBack(own, runId);
      await type(own, asha, 'UNPAID_DAYS', '1');
      await calculate(own, runId);
      await review(own, runId);
      await approve(own, runId);
      expect(await release()).toEqual({ released: 1 });
      const [first, ofBoss, second, ...more] = await versions();
      expect([first.takenBackAt, ofBoss.takenBackAt]).toEqual([expect.any(Date), expect.any(Date)]);
      expect(second).toMatchObject({ employeeId: asha, version: 2, takenBackAt: null, printed: { issue: { version: 2 }, days: { paid: 30, unpaid: 1 } } });
      expect(more).toEqual([]);
    });

    it('a number that somebody shares with a hidden person is named to the Owner alone', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000, { upiId: 'one@bank' });
      await hide(own, await paid(own, 'Boss', 20_000, { upiId: 'one@bank' }));
      const runId = await runOf(own);
      expect((await check(own, runId, own.owner)).lookAt.map(({ name, text }) => [name, text])).toEqual([['Asha', 'Has the same UPI ID as Boss.']]);
      for (const user of [own.hr, own.accountant]) expect(await check(own, runId, user)).toMatchObject({ mustFix: [], lookAt: [], salaryChanged: [] });
    });
  });

  describe('the settings of the pay', () => {
    it('start in a month that is over until the first run is finished, and then only after today and after that run', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      const set = (key: string, value: unknown, from: string) => as(own, () => settings.set(own.hr, key, { value, from, reason: 'As agreed' }));
      expect((await read(own, runId)).payDue).toBe('2027-02-05');
      expect(await set('PAY_DAY', 3, '2027-01-01')).toMatchObject({ now: { value: 3, text: 'The 3rd of the month after' } });
      expect(await read(own, runId)).toMatchObject({ payDue: '2027-02-03', outOfDate: false });
      expect(await refusedWith(set('PAY_DAY', 6, '2027-01-01'))).toMatchObject({ status: 400, message: 'Choose a day from 1 to 5. In Tamil Nadu the salary is due on the 5th at the latest.', details: { field: 'value' } });
      expect(await outcome(set('DAYS_FROM', 'TYPED', '2027-01-01'))).toBe('done');
      await review(own, runId);
      for (const [key, value] of [['PAY_DAY', 4], ['DAYS_FROM', 'TYPED']] as const) {
        for (const from of ['2027-01-01', '2027-02-01']) expect(await refusedWith(set(key, value, from))).toMatchObject({ status: 400, message: 'Choose a month from March 2027 to February 2028.', details: { field: 'from' } });
        expect(await outcome(set(key, value, '2027-03-01'))).toBe('done');
      }
      expect(await read(own, runId)).toMatchObject({ payDue: '2027-02-03', outOfDate: false });
      // March can be paid already, and then its pay day stays.
      await review(own, await runOf(own, '2027-03'));
      const { coming: [{ id }] } = (await as(own, () => settings.list(own.hr))).find(({ key }) => key === 'PAY_DAY')!;
      expect(await outcome(as(own, () => settings.takeBack(own.hr, 'PAY_DAY', id!)))).toBe('409 SETTING_HAS_STARTED');
    });

    it('days from attendance come from the closed month, and only from there', async () => {
      const own = await payCompany();
      const { companyId } = own;
      const employeeId = await paid(own, 'Asha', 18_000);
      const set = as(own, () => settings.set(own.hr, 'DAYS_FROM', { value: 'ATTENDANCE', from: '2027-01-01', reason: 'Everybody checks in' }));
      expect(await refusedWith(set)).toMatchObject({ status: 400, message: 'Month close is not switched on for your company, so the days cannot come from there.' });
      await prisma.hrCompanyRule.updateMany({ where: { companyId, key: 'DAYS_FROM' }, data: { value: 'ATTENDANCE' } });
      expect(await outcome(type(own, employeeId, 'UNPAID_DAYS', '1'))).toMatch(/^400/);

      const runId = await runOf(own);
      expect((await read(own, runId)).notCalculated).toMatchObject([{ employeeId, reason: 'NOT_LOCKED', link: '/hr/month-close?month=2027-01' }]);
      const days = Array.from({ length: 31 }, (_, at) => {
        const date = `2027-01-${String(at + 1).padStart(2, '0')}`;
        const [isOff, isAbsent] = [parseDay(date).getUTCDay() === 0, date === '2027-01-05'];
        const half = { due: 240, unpaid: isAbsent ? 240 : 0, overLimit: 0, missed: 0, permission: 0, normal: isAbsent || isOff ? 0 : 240 };
        const pay = {
          date, employed: true, kind: isOff ? 'OFF' : 'SHIFT', holidayKind: null, unpaidHalves: isAbsent ? 2 : 0, absentHalves: isAbsent ? 2 : 0, unpaidHalfMinutes: isAbsent ? 480 : 0, overLimitMinutes: 0,
          missedMinutes: 0, dueMinutes: 480, leave: false, paidLeaveHalves: 0, leaveKind: null, permissionMinutes: 0, normalMinutes: half.normal * 2, extraMinutes: 0, weekMinutes: 0, holidayHalves: 0,
          shopId: own.shopId, halves: [half, half],
        };
        return { companyId, employeeId, date: parseDay(date), day: {}, pay };
      });
      await prisma.hrMonthLock.create({ data: { companyId, month: parseDay('2027-01-01'), key: randomUUID(), lockedAt: new Date(), days: { create: days } } as never });
      // Without payslips nothing can be out of date.
      expect(await read(own, runId)).toMatchObject({ outOfDate: false, notCalculated: [] });
      await calculate(own, runId);
      // 18,000 less one of 31 days.
      expect((await prisma.payslip.findFirstOrThrow({ where: { runId } })).gross.toFixed(2)).toBe('17419.35');
      expect(await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).toMatchObject({ rules: { DAYS_FROM: 'ATTENDANCE', ONE_DAY_PAY: 'MONTH_DAYS', CUT_LATE: false } });
      expect((await as(own, () => inputs.list(own.hr, JANUARY)))).toMatchObject({ daysFrom: 'ATTENDANCE', people: [{ takes: [], closed: { openDays: 0, unpaidDays: 1, missedMinutes: 480 } }] });
      // Every day is closed, so the switch is not needed any more.
      expect((await check(own, runId)).mustFix).toEqual([]);
      await prisma.hrLockedDay.updateMany({ where: { companyId }, data: { standing: false } });
      expect(await read(own, runId)).toMatchObject({ outOfDate: true, notCalculated: [{ reason: 'NOT_LOCKED' }] });
      expect((await check(own, runId)).mustFix.map(({ code }) => code)).toEqual(['MONTH_CLOSE_OFF', 'NOT_LOCKED']);
    });

    describe('with days from attendance over the end of a month', () => {
      type Kept = { state?: string; roster?: string; absent?: true };
      /** Closes these days, 8 hours of work on each but Sunday. */
      async function close({ companyId, shopId }: Own, employeeId: string, month: string, others: Record<string, Kept> = {}) {
        const first = parseDay(`${month}-01`);
        const count = new Date(Date.UTC(first.getUTCFullYear(), first.getUTCMonth() + 1, 0)).getUTCDate();
        const days = Array.from({ length: count }, (_, at) => {
          const date = `${month}-${String(at + 1).padStart(2, '0')}`;
          const { state = 'DONE', roster, absent } = others[date] ?? {};
          const isOff = !roster && parseDay(date).getUTCDay() === 0;
          return { companyId, employeeId, date: parseDay(date), day: { state, kind: roster ?? (isOff ? 'OFF' : 'SHIFT'), workedMinutes: isOff ? 0 : 480 }, pay: payDay(date, shopId, { isOff, absent, isUnknown: state === 'NO_ATTENDANCE' }) };
        });
        await prisma.hrMonthLock.create({ data: { companyId, month: first, key: randomUUID(), lockedAt: new Date(), days: { create: days } } as never });
      }
      function payDay(date: string, shopId: string, { isOff = false, absent = false, isUnknown = false }: { isOff?: boolean; absent?: boolean; isUnknown?: boolean } = {}) {
        const half = { due: 240, unpaid: absent ? 240 : 0, overLimit: 0, missed: 0, permission: 0, normal: isOff || absent || isUnknown ? 0 : 240 };
        return {
          date, employed: true, kind: isOff ? 'OFF' : 'SHIFT', holidayKind: null, unpaidHalves: absent ? 2 : 0, absentHalves: absent ? 2 : 0, unpaidHalfMinutes: half.unpaid * 2, overLimitMinutes: 0, missedMinutes: 0,
          dueMinutes: 480, leave: false, paidLeaveHalves: 0, leaveKind: null, permissionMinutes: 0, normalMinutes: half.normal * 2, extraMinutes: 0, weekMinutes: 0, holidayHalves: 0, shopId, halves: [half, half],
        };
      }
      /** Somebody paid 90 an hour. March 2027 is the first month of the new payroll, and both months come from attendance. */
      async function hourly(until?: string) {
        const own = await payCompany();
        const { companyId, basic, owner } = own;
        at('2027-05-02');
        await startedFrom(prisma, companyId, '2027-03');
        await prisma.hrCompanyRule.updateMany({ where: { companyId, key: 'DAYS_FROM' }, data: { value: 'ATTENDANCE' } });
        const { id: employeeId } = await prisma.employee.create({ data: { companyId, shopId: own.shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name: 'Asha', payType: 'HOURLY', joiningDate: parseDay('2024-03-04') } });
        await payLine(own, employeeId, basic, 90, { payType: 'HOURLY', ...(until && { effectiveTo: parseDay(until) }) });
        await setCovers(prisma, { companyId, userId: owner.id, employeeId }, '2027-03', { pf: 'PF_AND_PENSION', esi: 'IN' });
        await freeFromTax(prisma, companyId, employeeId);
        await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'UPI', upiId: 'asha@bank', applied: true, enteredAt: parseDay('2026-01-01') } });
        return { own, employeeId };
      }
      const earned = async (runId: string) => (await prisma.payslipLine.findMany({ where: { payslip: { runId }, type: 'EARNING' }, orderBy: { amount: 'desc' }, select: { amount: true } })).map(({ amount }) => amount.toFixed(2));

      it('a day off is paid in the month in which its week ends, with what HR has changed since the month before was closed', async () => {
        const { own, employeeId } = await hourly();
        await close(own, employeeId, '2027-03');
        await close(own, employeeId, '2027-04');
        const runId = await runOf(own, '2027-04');
        // 26 days of work and the Sundays 4, 11 and 18; the 25th waits. Beside it 28 March.
        expect(await earned(runId)).toEqual(['20880.00', '720.00']);
        await prisma.hrPaidDayChange.create({
          data: { companyId: own.companyId, employeeId, date: parseDay('2027-03-29'), first: 'ABSENT', second: 'ABSENT', pay: payDay('2027-03-29', own.shopId, { absent: true }), reason: 'Was not here', enteredAt: new Date() },
        });
        expect(await read(own, runId)).toMatchObject({ outOfDate: true });
        await calculate(own, runId);
        expect(await earned(runId)).toEqual(['20880.00']);
      });

      it('a day off is paid by the hour also when the pay is per month from the next day on', async () => {
        const { own, employeeId } = await hourly('2027-03-31');
        await payLine(own, employeeId, own.basic, 18_000, { effectiveFrom: parseDay('2027-04-01') });
        await close(own, employeeId, '2027-03');
        await close(own, employeeId, '2027-04');
        expect(await earned(await runOf(own, '2027-04'))).toEqual(['18000.00', '720.00']);
      });

      it('a day off that was paid ahead is not paid again when the last day goes', async () => {
        const { own, employeeId } = await hourly();
        await close(own, employeeId, '2027-03');
        await close(own, employeeId, '2027-04');
        const lastDay = (exitDate: Date | null) => prisma.employee.update({ where: { id: employeeId }, data: { exitDate } });
        await lastDay(parseDay('2027-03-31'));
        const march = await runOf(own, '2027-03');
        // 27 days of work and all four Sundays.
        expect(await earned(march)).toEqual(['22320.00']);
        await review(own, march);
        await lastDay(null);
        expect(await earned(await runOf(own, '2027-04'))).toEqual(['20880.00']);
      });

      it('days before attendance began take typed hours, and are days off as the first usual shift has them', async () => {
        const { own, employeeId } = await hourly();
        const { companyId } = own;
        const before = Object.fromEntries(['01', '02', '03', '04', '05', '06', '07'].map((day) => [`2027-03-${day}`, { state: 'NO_ATTENDANCE', roster: 'NO_SHIFT' }]));
        await close(own, employeeId, '2027-03', before);
        const { id: shiftId } = await prisma.shift.create({ data: { companyId, name: 'Day', versions: { create: { companyId, starts: 600, ends: 1080 } } } as never });
        await prisma.hrUsualShift.create({ data: { companyId, employeeId, shiftId, validFrom: parseDay('2027-03-08'), weeklyOffs: [0] } });
        const runId = await runOf(own, '2027-03');
        expect((await read(own, runId)).notCalculated).toMatchObject([{ employeeId, reason: 'HOURS_MISSING' }]);
        expect((await as(own, () => inputs.list(own.hr, '2027-03'))).people).toMatchObject([{ takes: ['UNPAID_DAYS', 'HOURS'], closed: { untimedDays: 6 } }]);
        await type(own, employeeId, 'HOURS', '48', { month: '2027-03' });
        await calculate(own, runId);
        // 27 days of 8 hours and the Sundays 7, 14 and 21.
        expect(await earned(runId)).toEqual(['21600.00']);
      });

      /** So that nobody has to decide anything about PF and ESI from month to month. */
      const withoutPfAndEsi = ({ companyId }: Own) =>
        prisma.hrPayroll.update({ where: { companyId }, data: { pfRegistered: false, pfCode: null, pfSince: null, esiRegistered: false, esiCode: null, esiSince: null } });

      describe('of months that are paid', () => {
        /** March and April are paid, and May is closed. The time is a month later than every one of these steps. */
        async function paidTwice() {
          const { own, employeeId } = await hourly();
          await withoutPfAndEsi(own);
          await close(own, employeeId, '2027-03');
          await close(own, employeeId, '2027-04');
          at('2027-05-03');
          await review(own, await runOf(own, '2027-03'));
          at('2027-05-04');
          await review(own, await runOf(own, '2027-04'));
          at('2027-06-02');
          await close(own, employeeId, '2027-05');
          return { own, employeeId };
        }
        /** What the run of May brings. `everything`: from all closed days of every month, as a last pay reads them. */
        const inMay = (own: Own, employeeId: string, everything = false) => as(own, async () => {
          const start = monthStart('2027-05');
          const { people, ...company } = await loadRun(prisma, own.companyId, { id: null, month: start, reviewedAt: null, ...(everything && { other: { people: [employeeId], ownerOnly: false, type: 'LEAVER' as const } }) });
          const person = people.find(({ id }) => id === employeeId)!;
          const result = personRun(person, company, { id: null, month: monthOf(start), ownerOnly: false });
          if (!result || 'problem' in result) throw new Error(result?.problem.text ?? 'Nothing');
          const tooMuch = result.slips.flatMap(({ lines }) => lines.filter(({ detail }) => detail?.of === 'OVERPAID').map(({ amount }) => amount.toFixed(2)));
          return { days: person.closedDays!.length, first: person.closedDays![0].date, tooMuch, slips: JSON.parse(JSON.stringify(result.slips)) as unknown };
        });
        /** The same payslips, whichever days are read. */
        const sameInMay = async (own: Own, employeeId: string) => {
          const [some, all] = [await inMay(own, employeeId), await inMay(own, employeeId, true)];
          expect(some.slips).toEqual(all.slips);
          expect(all.days).toBe(92);
          return some;
        };

        it('none is read while nothing of them has changed', async () => {
          const { own, employeeId } = await paidTwice();
          // May, and the week that ends on its first day.
          expect(await sameInMay(own, employeeId)).toMatchObject({ days: 37, first: '2027-04-25', tooMuch: [] });
        });

        it('a day that was changed since is settled as before, and so is one whose change was taken back', async () => {
          const { own, employeeId } = await paidTwice();
          const { id } = await prisma.hrPaidDayChange.create({
            data: { companyId: own.companyId, employeeId, date: parseDay('2027-03-10'), first: 'ABSENT', second: 'ABSENT', pay: payDay('2027-03-10', own.shopId, { absent: true }), reason: 'Was not here', enteredAt: new Date() },
          });
          // The day, and the Sunday of its week.
          expect(await sameInMay(own, employeeId)).toMatchObject({ first: '2027-03-01', tooMuch: ['1440.00'] });
          await prisma.hrPaidDayChange.update({ where: { id }, data: { takenBackAt: new Date() } });
          expect(await sameInMay(own, employeeId)).toMatchObject({ first: '2027-03-01', tooMuch: [] });
        });

        it('a month that was opened and closed again since is settled as before', async () => {
          const { own, employeeId } = await paidTwice();
          const [{ id }] = await prisma.hrMonthLock.findMany({ where: { companyId: own.companyId, month: parseDay('2027-03-01') } });
          await prisma.hrMonthLock.update({ where: { id }, data: { reopenedAt: new Date(), reopenReason: 'One day was wrong' } });
          await prisma.hrLockedDay.updateMany({ where: { lockId: id }, data: { standing: false } });
          await close(own, employeeId, '2027-03', { '2027-03-10': { absent: true } });
          expect(await sameInMay(own, employeeId)).toMatchObject({ first: '2027-03-01', tooMuch: ['1440.00'] });
        });

        it('200 people with twelve of them take as many queries as 3, and only the days of the month that is paid', async () => {
          const year = Array.from({ length: 13 }, (_, later) => monthText(monthsLater(monthStart('2027-03'), later)));
          const DRAFT = year[12];
          const dayAfter = (month: string, day: string) => `${monthText(monthsLater(monthStart(month), 1))}-${day}`;
          const paidFor = async (count: number) => {
            at('2027-02-02');
            const own = await payCompany();
            const { companyId, shopId } = own;
            await withoutPfAndEsi(own);
            await startedFrom(prisma, companyId, year[0]);
            await prisma.hrCompanyRule.updateMany({ where: { companyId, key: 'DAYS_FROM' }, data: { value: 'ATTENDANCE' } });
            const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, shopId, employeeCode: `D-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04') }));
            await prisma.employee.createMany({ data: staff });
            const day = parseDay('2026-01-01');
            await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: own.basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, createdAt: day, effectiveFrom: day })) });
            await freeFromTax(prisma, companyId, ...staff.map(({ id }) => id));
            let runId = '';
            for (const month of year) {
              at(dayAfter(month, '01'));
              const first = parseDay(`${month}-01`);
              const { id: lockId } = await prisma.hrMonthLock.create({ data: { companyId, month: first, key: randomUUID(), lockedAt: new Date() } });
              const days = staff.flatMap(({ id: employeeId }) => Array.from({ length: monthOf(first).days }, (_, later) => {
                const date = `${month}-${String(later + 1).padStart(2, '0')}`;
                const isOff = parseDay(date).getUTCDay() === 0;
                return { lockId, companyId, employeeId, date: parseDay(date), day: { state: 'DONE', kind: isOff ? 'OFF' : 'SHIFT', workedMinutes: isOff ? 0 : 480 }, pay: payDay(date, shopId, { isOff }) };
              }));
              for (let from = 0; from < days.length; from += 2000) await prisma.hrLockedDay.createMany({ data: days.slice(from, from + 2000) });
              at(dayAfter(month, '02'));
              runId = await runOf(own, month);
              if (month !== DRAFT) await review(own, runId);
            }
            return { own, runId };
          };
          const measured = async (count: number) => {
            const { own, runId } = await paidFor(count);
            const [counts, rows, seconds]: number[][] = [[], [], []];
            const steps = [() => read(own, runId), () => check(own, runId), () => review(own, runId), () => read(own, runId), () => sendBack(own, runId)];
            // Whoever reads first asks for the time zone too.
            for (const step of steps) await step();
            for (const step of steps) {
              const start = performance.now();
              rows.push(await queries.mostRows('hr_locked_days', async () => { counts.push(await queries.of(step)); }));
              seconds.push((performance.now() - start) / 1000);
            }
            const { netTotal } = await read(own, runId);
            process.stdout.write(`${count} people with 12 paid months: ${rows.join(', ')} days, ${counts.join(', ')} queries, ${seconds.map((one) => one.toFixed(2)).join(', ')} s\n`);
            return { counts, rows, seconds, netTotal };
          };
          const [few, many] = [await measured(3), await measured(200)];
          expect([few.netTotal, many.netTotal]).toEqual(['54000.00', '3600000.00']);
          expect(many.counts).toEqual(few.counts);
          // March 2028 with its 31 days, and the six before it.
          expect([Math.max(...few.rows), Math.max(...many.rows)]).toEqual([3 * 37, 200 * 37]);
          expect(Math.max(...many.seconds)).toBeLessThan(15);
        }, 900_000);
      });

      it('and a pay day before the 4th are never both saved', async () => {
        for (let round = 0; round < 3; round += 1) {
          const own = await payCompany();
          const { companyId, owner } = own;
          for (const feature of ['hr-attendance', 'hr-leave', 'hr-month-close'] as const) await flags.setEnabled(companyId, feature, true);
          await prisma.hrCompanyRule.create({ data: { companyId, key: 'CLOSE_FROM', value: '2027-01-01', validFrom: parseDay('2027-01-01'), reason: 'x', setById: owner.id } });
          const set = (key: string, value: unknown) => as(own, () => settings.set(own.hr, key, { value, from: '2027-04-01', reason: 'As agreed' }));
          const both = await Promise.all([set('DAYS_FROM', 'ATTENDANCE'), set('PAY_DAY', 1)].map(outcome));
          expect(both.sort()).toEqual(['400 value', 'done']);
        }
      });
    });

    it('the pay is due before a Sunday and before a holiday of the default shop', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      const holiday = (date: string, shopIds: string[] | null) =>
        prisma.hrHoliday.create({ data: { companyId: own.companyId, date: parseDay(date), name: 'Festival', kind: 'FESTIVAL', allShops: !shopIds, shops: shopIds ? { create: shopIds.map((shopId) => ({ shopId, companyId: own.companyId })) } : undefined } });
      await holiday('2027-02-05', [own.shopId]);
      expect((await read(own, runId)).payDue).toBe('2027-02-04');
      await holiday('2027-02-04', null);
      expect(await as(own, () => payroll.listRuns(own.hr))).toMatchObject([{ id: runId, method: 'FULL', payDue: '2027-02-03' }]);
    });
  });

  describe('at the same moment', () => {
    const FIVE_TIMES = [1, 2, 3, 4, 5];
    const both = (...works: (() => Promise<unknown>)[]) => Promise.all(works.map((work) => outcome(work())));

    it('two people send a run, or one says yes and the other sends it back: one of them is done', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, runId);
        const send = (user: RequestUser) => () => as(own, () => payroll.review(user, runId, { calculation, confirmed: pointsOf({ lookAt }) }));
        expect([round, (await both(send(own.hr), send(own.owner))).sort()]).toEqual([round, ['409 RUN_STATUS_CHANGED', 'done']]);
        const { netTotal, reviewedAt } = await read(own, runId);
        const yes = () => as(own, () => payroll.approve(own.owner, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
        expect([round, (await both(yes, () => sendBack(own, runId, 'REVIEW', own.hr))).sort()]).toEqual([round, ['409 RUN_STATUS_CHANGED', 'done']]);
        const { status } = await read(own, runId);
        if (status === 'APPROVED') await sendBack(own, runId);
      }
    });

    it('a run is sent while something is typed for its month: the review does not have it, or nothing is typed', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, runId);
        const answers = await both(() => as(own, () => payroll.review(own.hr, runId, { calculation, confirmed: pointsOf({ lookAt }) })), () => type(own, asha, 'INCOME_TAX', '10'));
        expect([round, [['done', '409 RUN_NOT_DRAFT'], ['409 RUN_OUT_OF_DATE', 'done']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] === 'done') await sendBack(own, runId);
        await calculate(own, runId);
      }
    });

    it('a run is sent while it is calculated, or while the pay of somebody in it is changed: it has the newest pay, or says that it is out of date', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000);
      const runId = await runOf(own);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, runId);
        const send = () => as(own, () => payroll.review(own.hr, runId, { calculation, confirmed: pointsOf({ lookAt }) }));
        const calculated = await both(send, () => calculate(own, runId, own.owner));
        expect([round, [['done', 'done'], ['done', '409 RUN_STATUS_CHANGED']]]).toEqual([round, expect.arrayContaining([calculated])]);
        await sendBack(own, runId);
        const raised = await both(send, () => as(own, () => payroll.addStructureLine(own.hr, asha, { componentId: own.basic, amount: 18_000 + round * 100, effectiveFrom: '2027-01-01', reason: 'Raise' })));
        expect([round, [['done', 'done'], ['409 RUN_OUT_OF_DATE', 'done']]]).toEqual([round, expect.arrayContaining([raised])]);
        expect((await read(own, runId)).outOfDate).toBe(true);
        if (raised[0] === 'done') await sendBack(own, runId);
        await calculate(own, runId);
      }
    });

    it('a run is sent while the start is taken back: the run is gone, or the start stays', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      let runId = await runOf(own);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, runId);
        const { version } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
        const answers = await both(() => as(own, () => payroll.review(own.hr, runId, { calculation, confirmed: pointsOf({ lookAt }) })), () => as(own, () => setup.takeBackStart(own.owner, false, version)));
        expect([round, [['404', 'done'], ['done', '409 RUN_NOT_DRAFT']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] === 'done') await sendBack(own, runId);
        else {
          await startedFrom(prisma, own.companyId, JANUARY);
          runId = await runOf(own);
        }
      }
    });

    it('a run is sent while the pay of somebody in it is hidden: it goes without them, or the pay is not hidden yet', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const boss = await paid(own, 'Boss', 20_000);
      const runId = await runOf(own);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, runId);
        const answers = await both(() => as(own, () => payroll.review(own.hr, runId, { calculation, confirmed: pointsOf({ lookAt }) })), () => hide(own, boss));
        expect([round, [['done', '409 RUN_NOT_FINISHED'], ['409 RUN_CHANGED', 'done']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] === 'done') await sendBack(own, runId);
        else await as(own, () => hiddenPay.set(own.owner, boss, { hidden: false }));
        await calculate(own, runId);
      }
    });

    it('a month goes back while the next one that takes its rest is sent: one of them is refused', async () => {
      const { own } = await five();
      const january = await runOf(own);
      await review(own, january);
      at('2027-03-02');
      const february = await runOf(own, FEBRUARY);
      for (const round of FIVE_TIMES) {
        const { calculation, lookAt } = await check(own, february);
        const answers = await both(() => as(own, () => payroll.review(own.hr, february, { calculation, confirmed: pointsOf({ lookAt }) })), () => sendBack(own, january));
        expect([round, [['done', '409 LATER_RUN_USES_IT'], ['409 RUN_OUT_OF_DATE', 'done']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] === 'done') await sendBack(own, february);
        else await review(own, january);
        await calculate(own, february);
      }
    });
  });

  it('200 people take as many queries as 3, and a few seconds', async () => {
    const own = await payCompany();
    const { companyId } = own;
    const crowd = async (count: number) => {
      const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, shopId: own.shopId, employeeCode: `C-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04') }));
      await prisma.employee.createMany({ data: staff });
      const day = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: own.basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, createdAt: day, effectiveFrom: day })) });
      const decided = staff.map(({ id }) => ({ companyId, employeeId: id, month: monthStart(JANUARY), enteredById: own.owner.id, enteredAt: new Date() }));
      await prisma.hrPfCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'PF_AND_PENSION' as const, employeeOn: 'CEILING' as const, employerOn: 'CEILING' as const })) });
      await prisma.hrEsiCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'IN' as const })) });
      await freeFromTax(prisma, companyId, ...staff.map(({ id }) => id));
    };
    await crowd(3);
    const runId = await runOf(own);
    const measure = async () => {
      const [counts, seconds]: number[][] = [[], []];
      for (const work of [() => check(own, runId), () => review(own, runId), () => read(own, runId), () => sendBack(own, runId)]) {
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
    expect(many.seconds[1]).toBeLessThan(10);
    expect(many.seconds[2]).toBeLessThan(2);
  });
});

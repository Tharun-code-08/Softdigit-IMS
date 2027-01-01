import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type HrPayInputKind, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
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
import type { GiveAdvanceDto } from '../src/modules/payroll/owed/advances.dto';
import { AdvancesService } from '../src/modules/payroll/owed/advances.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { monthsLater, monthStart } from '../src/modules/payroll/pay-months';
import { RunPaymentsService } from '../src/modules/payroll/payments/run-payments.service';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PayslipsService } from '../src/modules/payroll/payslips/payslips.service';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { CoversService } from '../src/modules/payroll/statutory/covers.service';
import { EmployeePayService } from '../src/modules/payroll/statutory/employee-pay.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, sendForReview, setCovers, startedFrom } from './helpers/pay-ready';

const MIGRATIONS = ['20270724090000_hr_owed_kinds', '20270724091000_hr_owed', '20270724092000_hr_pay_input_left_out', '20270724093000_hr_payslip_holds_month', '20270724094000_hr_payslip_line_month', '20270724123000_hr_pay_input_kinds', '20270724124000_hr_input_checks'];

/** Advances, arrears, pay that was too much, months that no run has paid, and leaving somebody out, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('What is owed in the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  let advances: AdvancesService;
  let payments: RunPaymentsService;
  let payslips: PayslipsService;
  let setup: PaySetupService;
  let pay: EmployeePayService;
  let covers: CoversService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(240_000);

  const [NOVEMBER, DECEMBER, JANUARY, FEBRUARY, MARCH] = ['2026-11', '2026-12', '2027-01', '2027-02', '2027-03'];
  const FIVE_TIMES = [1, 2, 3, 4, 5];
  type FullRun = Awaited<ReturnType<typeof fullRun>>;
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; admin: RequestUser; basic: string; damage: string };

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
    advances = new AdvancesService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    // The PDFs are not made here.
    const queue = { begin: async () => undefined } as never;
    payments = new RunPaymentsService(prisma, audit, payroll, queue, new PayrollBooks(payrollPortStub()));
    payslips = new PayslipsService(prisma, audit, {} as never, queue, {} as never);
    setup = new PaySetupService(prisma, audit, payroll, new PayrollBooks(payrollPortStub()));
    pay = new EmployeePayService(prisma, audit, office, payroll);
    covers = new CoversService(prisma, audit, office);
  });
  beforeEach(() => { at('2026-12-02'); });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    if (!prisma) return;
    // What was paid back holds what is owed, and payslips hold the employees.
    await prisma.hrOwedPayment.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.companyMembership.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  const RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
  async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id, email } = await prisma.user.create({ data: { name, email: `ow-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
  }
  /** Registered for PF and ESI since October 2026. The new payroll makes the runs from a month on. */
  async function payCompany(firstMonth = NOVEMBER): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `OW${tag}${++seq}`, companyName: `Owed ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    const reads = { permissions: ['employee:read', 'payroll:read'] };
    const [accountant, admin] = [await login(companyId, 'Kavin', RoleName.ACCOUNTANT, reads), await login(companyId, 'Arun', RoleName.ADMIN, { ...reads, seesPay: true })];
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `OW-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `ow-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place: 'TOWN' });
    await startedFrom(prisma, companyId, firstMonth);
    const { id: damage } = await prisma.salaryComponent.create({ data: { companyId, code: 'DAMAGE', name: 'Damage', type: 'DEDUCTION', kind: 'DAMAGE' } });
    return { companyId, shopId, owner, hr, accountant, admin, basic: basic.id, damage };
  }
  type Hired = Partial<Prisma.EmployeeUncheckedCreateInput> & { esi?: 'IN' | 'OUT' | null };
  /** Somebody who has worked here for years, is in PF with pension, and is free from professional tax. `esi`: null while nobody has decided about PF and ESI. */
  async function paid(of: Own, name: string, amount = 18_000, { esi = 'IN', ...more }: Hired = {}): Promise<string> {
    const { companyId, shopId, owner, basic } = of;
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), ...more } });
    const day = parseDay('2026-01-01');
    await prisma.employeeSalaryStructureLine.create({ data: { companyId, employeeId, componentId: basic, amount, payType: 'MONTHLY', typedOn: day, createdAt: day, effectiveFrom: day } });
    if (esi) await setCovers(prisma, { companyId, userId: owner.id, employeeId }, '2026-10', { pf: 'PF_AND_PENSION', esi });
    await freeFromTax(prisma, companyId, employeeId);
    await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'UPI', upiId: `${name.toLowerCase()}@bank`, applied: true, enteredAt: day } });
    return employeeId;
  }
  const raise = (of: Own, employeeId: string, amount: number, effectiveFrom: string) => as(of, () => payroll.addStructureLine(of.owner, employeeId, { componentId: of.basic, amount, effectiveFrom, reason: 'As agreed' }));

  type More = Partial<NewPayInputDto> & { user?: RequestUser };
  /** Types something. A number takes the place of the one that is there. */
  async function type(of: Own, employeeId: string, kind: HrPayInputKind, value: string | null, month: string, { user = of.hr, ...more }: More = {}) {
    const live = await prisma.hrPayInput.findFirst({ where: { employeeId, month: monthStart(month), kind, takenOutAt: null } });
    const content = value === null ? {} : isNumberKind(kind) ? { number: value, replaces: live?.id ?? null } : { amount: value };
    return as(of, () => inputs.add(user, { employeeId, month, kind, key: randomUUID(), reason: 'As told', ...content, ...more }));
  }
  const typedIn = async (of: Own, month: string, user = of.hr, ownerOnly = false) => (await as(of, () => inputs.list(user, month, ownerOnly))).people;
  const personIn = async (of: Own, employeeId: string, ...where: [month: string, user?: RequestUser, ownerOnly?: boolean]) => (await typedIn(of, ...where)).find(({ employee }) => employee.id === employeeId)!;
  const hide = (of: Own, employeeId: string, hidden = true) => as(of, () => hiddenPay.set(of.owner, employeeId, { hidden }));

  const create = (of: Own, month: string, ownerOnly?: true) => as(of, () => payroll.createRun(ownerOnly ? of.owner : of.hr, { periodYear: Number(month.slice(0, 4)), periodMonth: Number(month.slice(5)), ownerOnly }));
  const calculate = (of: Own, runId: string) => as(of, () => payroll.generate(of.owner, runId));
  /** A new run of a month, calculated: that of HR, or the own one of the Owner. */
  const runOf = async (of: Own, month: string, ownerOnly?: true) => {
    const { id } = await create(of, month, ownerOnly);
    await calculate(of, id);
    return id;
  };
  const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
  const check = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.checkRun(user, runId));
  const review = (of: Own, runId: string) => as(of, () => sendForReview(payroll, of.owner, runId));
  const approve = async (of: Own, runId: string) => {
    const { netTotal, reviewedAt } = await read(of, runId);
    return as(of, () => payroll.approve(of.owner, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
  };
  const finish = async (of: Own, runId: string) => { await review(of, runId); await approve(of, runId); };
  const finished = async (of: Own, month: string, ownerOnly?: true) => {
    const runId = await runOf(of, month, ownerOnly);
    await finish(of, runId);
    return runId;
  };
  const sendBack = (of: Own, runId: string, user = of.owner) => as(of, () => payroll.returnToDraft(user, runId, { reason: 'Once more' }));
  /** "Asha 2026-11 1570.00" for each payslip. */
  const slipsOf = ({ payslips }: FullRun) => payslips.map(({ employee, month, net }) => `${employee.name} ${month} ${net}`).sort();
  const linesOf = ({ payslips }: FullRun, employeeId: string) => payslips.filter((payslip) => payslip.employeeId === employeeId).flatMap(({ lines }) => lines.map(({ name, amount }) => `${name} ${amount}`));
  const story = async (of: Own, user = of.owner) => (await as(of, () => history.list(user, { kind: 'pay', take: 100 }))).data;

  type Given = Partial<GiveAdvanceDto> & { user?: RequestUser };
  const give = (of: Own, employeeId: string, { user = of.hr, ...more }: Given = {}) =>
    as(of, () => advances.give(user, { employeeId, amount: '6000', givenOn: '2026-12-02', monthlyCut: '2000', firstCut: DECEMBER, reason: 'School fees', key: randomUUID(), ...more }));
  const owedBy = (of: Own, user = of.owner, show: 'open' | 'all' = 'all') => as(of, () => advances.list(user, { show }));
  const inCash = (of: Own, id: string, amount: string, more: { paidOn?: string; key?: string; user?: RequestUser } = {}) =>
    as(of, () => advances.payBack(more.user ?? of.hr, id, { amount, paidOn: more.paidOn ?? new Date(Date.now()).toISOString().slice(0, 10), how: 'CASH', reference: null, key: more.key ?? randomUUID() }));
  const close = (of: Own, id: string, how: 'GIVEN_UP' | 'MISTAKE', left?: string, user = of.hr) => as(of, () => advances.close(user, id, { as: how, left, reason: 'As agreed', key: randomUUID() }));
  const takeBack = (of: Own, id: string, paymentId: string, user = of.hr) => as(of, () => advances.takeBack(user, id, paymentId, 'Typed twice'));

  const paymentsOf = (of: Own, runId: string, user = of.owner) => as(of, () => payments.of(user, runId));
  /** "Asha 15705.00 OPEN" for each payment. */
  const paidLines = async (of: Own, runId: string) => (await paymentsOf(of, runId)).payments.map(({ employee, amount, state }) => `${employee.name} ${amount} ${state}`);
  const paymentOf = async (of: Own, runId: string, name: string) => (await paymentsOf(of, runId)).payments.find(({ employee, state }) => employee.name === name && ['OPEN', 'HELD', 'PAID'].includes(state))!;
  /** Paid in cash today. */
  const payOut = async (of: Own, runId: string, name: string, user = of.hr) => {
    const { id, amount } = await paymentOf(of, runId, name);
    return as(of, () => payments.record(user, runId, { ids: [id], how: 'CASH', date: new Date(Date.now()).toISOString().slice(0, 10), reference: null, fileId: null, notPaidBy: [], expectedTotal: amount }));
  };
  const undo = async (of: Own, runId: string, name: string) => {
    const { id } = await paymentOf(of, runId, name);
    return as(of, () => payments.undo(of.hr, id, { as: 'MISTAKE', date: new Date(Date.now()).toISOString().slice(0, 10), reason: 'Not paid' }));
  };
  /** Those of a month, as people type them. */
  const liveHolds = async (employeeId: string) => (await prisma.hrPayInput.findMany({ where: { employeeId, kind: 'HOLD', runId: null, takenOutAt: null } })).map(({ month, reason }) => `${month.toISOString().slice(0, 7)} ${reason}`);

  const refusedWith = (work: Promise<unknown>) => work.then(() => { throw new Error('This was not refused'); }, (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, message, details } = error.getResponse() as { code?: string; message: string; details?: Record<string, unknown> };
    return { status: error.getStatus(), code, message, details };
  });
  /** Status with the code or the named field of a refusal, or 'done'. */
  const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });
  const both = (...works: (() => Promise<unknown>)[]) => Promise.all(works.map((work) => outcome(work())));

  it('tells the books of an advance and of what comes back, each once, with the account in the history', async () => {
    const own = await payCompany();
    const { companyId, shopId } = own;
    const accountOf = async (code: string, accountType: 'BANK' | 'CASH') => (await prisma.glAccount.create({ data: { companyId, code, name: `Own ${accountType}`, rootType: 'ASSET', accountType } })).id;
    const [bank, cash] = [await accountOf('1121', 'BANK'), await accountOf('1131', 'CASH')];
    const port = payrollPortStub();
    port.books.mockResolvedValue({ startsOn: parseDay('2026-12-01') });
    port.moneyAccounts.mockResolvedValue({ accounts: [{ id: bank, name: 'Own BANK', kind: 'BANK' }, { id: cash, name: 'Own CASH', kind: 'CASH' }], suggested: {} });
    port.hasMoneyEntry.mockResolvedValue(true);
    const told = new AdvancesService(prisma, new AuditService(prisma), new HrOffice(flags), new PayrollBooks(port));
    const asha = await paid(own, 'Asha');
    const advance = { employeeId: asha, amount: '6000', givenOn: '2026-12-02', monthlyCut: '2000', firstCut: DECEMBER, reason: 'School fees', key: randomUUID() };
    const answerOf = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => (error.getResponse() as { details?: { field?: string } }).details?.field);
    expect(await answerOf(as(own, () => told.give(own.hr, advance)))).toBe('booksAccountId');
    expect(await prisma.hrOwed.count({ where: { companyId } })).toBe(0);
    const { id } = await as(own, () => told.give(own.hr, { ...advance, booksAccountId: bank }));
    // The same request again.
    await as(own, () => told.give(own.hr, { ...advance, booksAccountId: bank }));
    expect(port.onMoneyMoved.mock.calls.map(([, moves]) => moves)).toMatchObject([[{ id, out: true, accountId: bank, shopId, reference: 'Advance', text: 'Advance to staff', amounts: [{ line: 'ADVANCES' }] }]]);
    expect(await prisma.hrOwed.findUniqueOrThrow({ where: { id } })).toMatchObject({ booksAccountId: bank });

    const back = { amount: '500', paidOn: '2026-12-02', how: 'CASH' as const, reference: null, key: randomUUID() };
    expect(await answerOf(as(own, () => told.payBack(own.hr, id, { ...back, booksAccountId: bank })))).toBe('booksAccountId');
    await as(own, () => told.payBack(own.hr, id, { ...back, booksAccountId: cash }));
    const payment = await prisma.hrOwedPayment.findFirstOrThrow({ where: { owedId: id } });
    expect(payment.booksAccountId).toBe(cash);
    expect(port.onMoneyMoved.mock.lastCall![1]).toMatchObject([{ id: payment.id, out: false, accountId: cash, reference: 'Advance', text: 'Advance paid back' }]);
    await as(own, () => told.takeBack(own.hr, id, payment.id, 'Typed twice'));
    expect(port.onMoneyUndone.mock.lastCall![1]).toMatchObject({ id: payment.id, day: parseDay('2026-12-02') });

    await as(own, () => told.close(own.hr, id, { as: 'MISTAKE', reason: 'Never given', key: randomUUID() }));
    expect(port.onMoneyUndone.mock.lastCall![1]).toMatchObject({ id, day: parseDay('2026-12-02') });
    const closing = await prisma.hrOwedPayment.findFirstOrThrow({ where: { owedId: id, how: 'MISTAKE' } });
    const again = () => as(own, () => told.takeBack(own.hr, id, closing.id, 'It was given'));
    // Closed in the books meanwhile: nobody chooses an account here, so the refusal names it.
    port.accountNow.mockResolvedValueOnce({ id: randomUUID(), name: '1129 Old bank' });
    await expect(again()).rejects.toMatchObject({ response: { code: 'ACCOUNT_CLOSED', message: expect.stringMatching(/^1129 Old bank takes no entries any more\./) } });
    expect(await prisma.hrOwedPayment.findUniqueOrThrow({ where: { id: closing.id } })).toMatchObject({ takenBackAt: null });
    // Merged into another one.
    port.accountNow.mockResolvedValueOnce({ id: cash, name: 'Own CASH' });
    await again();
    expect(port.onMoneyMoved.mock.lastCall![1]).toMatchObject([{ id, out: true, accountId: cash }]);
    expect(await prisma.hrOwed.findUniqueOrThrow({ where: { id } })).toMatchObject({ booksAccountId: cash });

    // What is given up stays in the books.
    const calls = () => [port.onMoneyMoved.mock.calls.length, port.onMoneyUndone.mock.calls.length];
    const before = calls();
    await as(own, () => told.close(own.hr, id, { as: 'GIVEN_UP', left: '6000', reason: 'As agreed', key: randomUUID() }));
    expect(calls()).toEqual(before);
    const lines = await prisma.hrHistory.findMany({ where: { companyId, action: { in: ['PAY_ADVANCE_GIVEN', 'PAY_OWED_PAID_BACK'] } }, orderBy: { createdAt: 'asc' } });
    expect(lines.map(({ changes }) => (changes as { field: string; to?: string }[]).find(({ field }) => field === 'account')?.to)).toEqual(['Own BANK', 'Own CASH']);
    // As when a run goes back with its debts: the entries stay, and the warning before the pay is hidden too.
    await prisma.hrOwedPayment.deleteMany({ where: { companyId } });
    await prisma.hrOwed.deleteMany({ where: { companyId } });
    expect(await as(own, () => hiddenPay.inBooks(own.owner, asha))).toEqual({ inBooks: true });
    expect(await as(own, async () => hiddenPay.inBooks(own.owner, await paid(own, 'Bala')))).toEqual({ inBooks: false });
  });

  describe('what the database keeps', () => {
    const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);

    it('refuses an advance without its plan, a plan of anything else, and a payment that says too little', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const { id: runId } = await create(own, NOVEMBER);
      const about = { companyId: own.companyId, employeeId: asha, amount: 600, madeAt: new Date() };
      const advance = { ...about, kind: 'ADVANCE', givenOn: parseDay('2026-12-02'), monthlyCut: 200, firstCut: monthStart(DECEMBER), reason: 'Fees', madeById: own.owner.id } as const;
      const overpaid = { ...about, kind: 'OVERPAID', month: monthStart(NOVEMBER), runId, parts: [] } as const;
      const owed = (data: Partial<Prisma.HrOwedUncheckedCreateInput>) => refusedBy(prisma.hrOwed.create({ data: { ...advance, key: randomUUID(), ...data } as Prisma.HrOwedUncheckedCreateInput }));
      expect(await owed({})).toBe('written');
      for (const without of [{ givenOn: null }, { monthlyCut: null }, { firstCut: null }, { reason: null }, { key: null }, { madeById: null }]) expect([without, await owed(without)]).toEqual([without, 'hr_owed_advance_check']);
      expect(await owed({ monthlyCut: 601 })).toBe('hr_owed_plan_check');
      expect(await owed({ firstCut: parseDay('2026-12-02') })).toBe('hr_owed_plan_check');
      expect(await owed({ month: monthStart(NOVEMBER) })).toBe('hr_owed_shape_check');
      const other = (data: object) => refusedBy(prisma.hrOwed.create({ data: { ...overpaid, ...data } }));
      expect([await other({}), await other({ parts: undefined }), await other({ skipped: [monthStart(DECEMBER)] }), await other({ reason: 'x' })]).toEqual(['written', 'hr_owed_shape_check', 'hr_owed_advance_check', 'hr_owed_advance_check']);

      const { id: owedId } = await prisma.hrOwed.findFirstOrThrow({ where: { employeeId: asha, kind: 'ADVANCE' } });
      const payment = (data: object) => refusedBy(prisma.hrOwedPayment.create({ data: { companyId: own.companyId, owedId, how: 'CASH', amount: 10, paidOn: new Date(), key: randomUUID(), enteredById: own.owner.id, enteredAt: new Date(), ...data } }));
      expect(await payment({})).toBe('written');
      for (const wrong of [{ amount: 0 }, { how: 'BANK' }, { how: 'GIVEN_UP' }, { how: 'MISTAKE' }]) expect([wrong, await payment(wrong)]).toEqual([wrong, 'hr_owed_payments_value_check']);
      expect(await payment({ takenBackAt: new Date() })).toBe('hr_owed_payments_taken_back_check');
      expect(await refusedBy(prisma.hrOwed.delete({ where: { id: owedId } }))).toBe('hr_owed_payments_owed_id_fkey');
    });

    it('leaves somebody out of a month once, with neither an amount nor a number', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const leftOut = (more: Partial<Prisma.HrPayInputUncheckedCreateInput> = {}) =>
        prisma.hrPayInput.create({ data: { companyId: own.companyId, employeeId: asha, month: monthStart(NOVEMBER), kind: 'LEAVE_OUT', key: randomUUID(), reason: 'As told', enteredById: own.hr.id, enteredAt: new Date(), ...more } });
      for (const wrong of [{ amount: 1 }, { number: 1 }]) expect([wrong, await refusedBy(leftOut(wrong))]).toEqual([wrong, 'hr_pay_inputs_value_check']);
      await leftOut();
      await expect(leftOut()).rejects.toMatchObject({ code: 'P2002' });
      await leftOut({ month: monthStart(DECEMBER) });
    });

    it('lets one payslip hold the month of a person, and only a line of arrears settle an earlier one', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const november = await finished(own, NOVEMBER);
      const { id: december } = await create(own, DECEMBER);
      const payslip = (holdsMonth: Date | null) => prisma.payslip.create({ data: { runId: december, companyId: own.companyId, employeeId: asha, forYear: 2026, forMonth: 11, holdsMonth } });
      await expect(payslip(monthStart(NOVEMBER))).rejects.toMatchObject({ code: 'P2002' });
      expect(await refusedBy(payslip(monthStart(DECEMBER)))).toBe('payslips_holds_month_check');
      const { id: payslipId } = await payslip(null);
      const line = (data: object) => refusedBy(prisma.payslipLine.create({ data: { payslipId, name: 'Line', type: 'EARNING', amount: 1, ...data } }));
      const month = monthStart(NOVEMBER);
      expect([await line({ kind: 'ARREARS', source: 'ARREARS' }), await line({ month }), await line({ kind: 'BASIC', source: 'PAY', month }), await line({ kind: 'ARREARS', source: 'ARREARS', month: parseDay('2026-11-02') })]).toEqual(Array(4).fill('payslip_lines_month_check'));
      expect(await line({ kind: 'ARREARS', source: 'ARREARS', month })).toBe('written');
      expect(await prisma.payslip.findFirstOrThrow({ where: { runId: november } })).toMatchObject({ holdsMonth: month });
    });

    it('running the migrations again changes nothing', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await type(own, await paid(own, 'Bala'), 'LEAVE_OUT', null, NOVEMBER);
      await give(own, asha);
      await finished(own, NOVEMBER);
      const rows = async () => ({
        payslips: await prisma.payslip.findMany({ where: { companyId: own.companyId } }), owed: await prisma.hrOwed.findMany({ where: { companyId: own.companyId } }),
        inputs: await prisma.hrPayInput.findMany({ where: { companyId: own.companyId } }), law: await prisma.hrLawValue.findMany({ where: { key: 'ADVANCE_LIMITS' } }),
      });
      const before = await rows();
      const checks = await prisma.$queryRaw<{ name: string; rule: string }[]>`SELECT conname AS name, pg_get_constraintdef(oid) AS rule FROM pg_constraint WHERE conrelid = 'hr_pay_inputs'::regclass AND contype = 'c'`;
      for (const name of MIGRATIONS) {
        const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
        await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
      }
      // A later migration can allow more kinds, and the tests after this one need its checks as they were.
      for (const { name, rule } of checks) await prisma.$executeRawUnsafe(`ALTER TABLE hr_pay_inputs DROP CONSTRAINT "${name}", ADD CONSTRAINT "${name}" ${rule}`);
      expect(await rows()).toEqual(before);
      expect(before.law).toMatchObject([{ state: 'TN', value: { months: 2, cuts: 12, part: 3 } }]);
    });
  });

  describe('December of four people', () => {
    /** November is finished without Devi, who was left out of it, and without Chitra, who was entered late. */
    async function four() {
      const own = await payCompany();
      const [asha, bala, devi] = [await paid(own, 'Asha'), await paid(own, 'Bala'), await paid(own, 'Devi')];
      await type(own, devi, 'LEAVE_OUT', null, NOVEMBER, { reason: 'Settles the leave first' });
      const november = await runOf(own, NOVEMBER);
      expect((await check(own, november)).lookAt.map(({ code, name, text }) => [code, name, text])).toEqual([['LEFT_OUT', 'Devi', 'Left out of this run: Settles the leave first. November 2026 comes with the next run.']]);
      await finish(own, november);
      at('2026-12-05');
      const chitra = await paid(own, 'Chitra', 18_000, { joiningDate: parseDay('2026-11-28') });
      await give(own, devi, { amount: '4000', monthlyCut: '4000', givenOn: '2026-12-05', firstCut: DECEMBER });
      await prisma.hrOwed.updateMany({ where: { employeeId: devi }, data: { givenOn: parseDay('2026-11-20'), firstCut: monthStart(NOVEMBER) } });
      at('2027-01-05');
      return { own, asha, bala, chitra, devi, november };
    }

    it('pays each month that no run has paid on a payslip of its own, and nothing twice', async () => {
      const { own, chitra, devi, november } = await four();
      expect(await read(own, november)).toMatchObject({ employeeCount: 2, netTotal: '31410.00' });
      const december = await runOf(own, DECEMBER);
      const run = await read(own, december);
      expect(slipsOf(run)).toEqual(['Asha 2026-12 15705.00', 'Bala 2026-12 15705.00', 'Chitra 2026-11 1570.00', 'Chitra 2026-12 15705.00', 'Devi 2026-11 11705.00', 'Devi 2026-12 15705.00']);
      expect(run).toMatchObject({ grossTotal: '91800.00', netTotal: '76095.00', employeeCount: 4, outOfDate: false, elsewhere: [] });
      expect(run.payslips.every(({ holdsMonth }) => holdsMonth)).toBe(true);
      expect((await check(own, december)).lookAt.filter(({ code }) => code === 'MISSED_MONTH').map(({ name, text }) => [name, text])).toEqual([
        ['Chitra', 'November 2026 was not paid yet and is in this run: ₹1,570 for 28 to 30 November.'], ['Devi', 'November 2026 was not paid yet and is in this run: ₹11,705 for 1 to 30 November.'],
      ]);
      await review(own, december);
      const hashes = async () => (await prisma.payslip.findMany({ where: { runId: december }, orderBy: { id: 'asc' }, select: { calcHash: true, holdsMonth: true } }));
      const before = await hashes();
      // The charge goes by the wages of December alone: 72,000.
      expect((await prisma.payrollRun.findUniqueOrThrow({ where: { id: december } })).pfAdmin.toFixed(2)).toBe('500.00');
      expect(await read(own, december)).toMatchObject({ status: 'REVIEW', outOfDate: false });

      at('2027-03-05');
      const january = await runOf(own, JANUARY);
      expect(slipsOf(await read(own, january))).toEqual(['Asha', 'Bala', 'Chitra', 'Devi'].map((name) => `${name} 2027-01 15705.00`));
      await finish(own, january);
      await finished(own, FEBRUARY);
      expect(await read(own, december)).toMatchObject({ outOfDate: false, netTotal: '76095.00' });
      expect(await hashes()).toEqual(before);
      expect(await owedBy(own)).toMatchObject([{ employee: { id: devi }, left: '0.00', taken: '4000.00', moves: [{ what: 'TAKEN', amount: '4000.00', month: NOVEMBER, run: { id: december, month: DECEMBER, ownerOnly: false, isApproved: false } }] }]);
      expect(await personIn(own, chitra, NOVEMBER)).toMatchObject({ state: 'IN_REVIEW', employedDays: 3 });
    });

    it('HR is asked about PF and ESI of a month that was finished without the person, and then the next run pays it', async () => {
      const own = await payCompany();
      await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      at('2027-01-05');
      const chitra = await paid(own, 'Chitra', 18_000, { joiningDate: parseDay('2026-11-28'), esi: null });
      const december = await runOf(own, DECEMBER);
      expect((await read(own, december, own.hr)).notCalculated).toMatchObject([{ employeeId: chitra, reason: 'NOT_DECIDED' }]);
      const { version, pf, esi } = await as(own, () => pay.of(own.hr, chitra));
      expect([pf?.open, esi?.open]).toMatchObject([{ month: NOVEMBER, cover: 'PF_AND_PENSION' }, { month: NOVEMBER, cover: 'IN' }]);
      const listed = (await as(own, () => covers.list(own.hr, { show: 'open' }))).people;
      expect(listed.map((one) => [one.employee.name, one.pf?.open?.month, one.esi?.open?.month])).toEqual([['Chitra', NOVEMBER, NOVEMBER]]);
      const people = [{ employeeId: chitra, version, pf: { month: NOVEMBER, cover: 'PF_AND_PENSION' as const }, esi: { month: NOVEMBER, cover: 'IN' as const, until: null } }];
      expect(await as(own, () => covers.accept(own.hr, { people }))).toEqual({ saved: 1, left: [] });
      await calculate(own, december);
      expect(slipsOf(await read(own, december, own.hr))).toEqual(['Asha 2026-12 15705.00', 'Chitra 2026-11 1570.00', 'Chitra 2026-12 15705.00']);
    });

    it('of two runs that both have November one goes to review, and the other is out of date', async () => {
      const { own } = await four();
      const [december, january] = [await runOf(own, DECEMBER), await runOf(own, JANUARY)];
      expect(slipsOf(await read(own, january)).filter((slip) => slip.includes(NOVEMBER))).toHaveLength(2);
      for (const round of FIVE_TIMES) {
        const answers = await both(() => review(own, december), () => review(own, january));
        expect([round, [...answers].sort()]).toEqual([round, ['409 RUN_OUT_OF_DATE', 'done']]);
        const held = await prisma.payslip.findMany({ where: { companyId: own.companyId, holdsMonth: monthStart(NOVEMBER) } });
        expect(held).toHaveLength(4);
        await sendBack(own, answers[0] === 'done' ? december : january);
        for (const runId of [december, january]) await calculate(own, runId);
      }
    });

    it('and once the later one has it, the draft of the month itself names who is in the other run', async () => {
      const own = await payCompany();
      const [asha, bala] = [await paid(own, 'Asha'), await paid(own, 'Bala')];
      await type(own, bala, 'LEAVE_OUT', null, NOVEMBER);
      const november = await finished(own, NOVEMBER);
      at('2027-01-05');
      const december = await runOf(own, DECEMBER);
      await review(own, december);
      await sendBack(own, november);
      const run = await read(own, november, own.hr);
      expect([run.elsewhere, run.payslips.map(({ employeeId }) => employeeId)]).toEqual([[{ id: bala, name: 'Bala', runId: december }], [asha]]);
      expect(await calculate(own, november)).toMatchObject({ created: 1 });
      await finish(own, november);
    });
  });

  describe('the payments of a run with several months', () => {
    /** November is finished without Devi, who is left out of it. Then December has two payslips of Devi, and one of Asha. */
    async function late() {
      const own = await payCompany();
      const [asha, devi] = [await paid(own, 'Asha'), await paid(own, 'Devi')];
      await type(own, devi, 'LEAVE_OUT', null, NOVEMBER);
      await finished(own, NOVEMBER);
      at('2027-01-05');
      return { own, asha, devi };
    }

    it('are one for each person over all payslips, and give out all of these payslips', async () => {
      const { own, devi } = await late();
      // It takes 4,000 of the pay of November.
      await give(own, devi, { amount: '4000', monthlyCut: '4000', givenOn: '2027-01-05', firstCut: JANUARY });
      await prisma.hrOwed.updateMany({ where: { employeeId: devi }, data: { givenOn: parseDay('2026-11-20'), firstCut: monthStart(NOVEMBER) } });
      const december = await finished(own, DECEMBER);
      expect(slipsOf(await read(own, december))).toEqual(['Asha 2026-12 15705.00', 'Devi 2026-11 11705.00', 'Devi 2026-12 15705.00']);
      const list = await paymentsOf(own, december, own.hr);
      expect(list).toMatchObject({ total: '43115.00', payslipsLeft: [], payments: [{ employee: { name: 'Asha' }, amount: '15705.00', givesPayslip: true }, { employee: { name: 'Devi' }, amount: '27410.00', givesPayslip: true }] });

      expect(await payOut(own, december, 'Devi')).toEqual({ ok: true, released: 2 });
      const givenOut = async () => (await prisma.payslipVersion.findMany({ where: { runId: december, takenBackAt: null }, orderBy: [{ month: 'asc' }, { employeeId: 'asc' }] })).map(({ employeeId, month }) => [employeeId === devi ? 'Devi' : 'Asha', month.toISOString().slice(0, 7)]);
      expect(await givenOut()).toEqual([['Devi', NOVEMBER], ['Devi', DECEMBER]]);
      // With one of the two missing again there is one to give out.
      await undo(own, december, 'Devi');
      expect(await paymentOf(own, december, 'Devi')).toMatchObject({ state: 'OPEN', amount: '27410.00', givesPayslip: false });
      await prisma.payslipVersion.updateMany({ where: { runId: december, employeeId: devi, month: monthStart(NOVEMBER) }, data: { takenBackAt: new Date(), takenBackById: own.owner.id } });
      expect(await paymentOf(own, december, 'Devi')).toMatchObject({ givesPayslip: true });
      expect(await payOut(own, december, 'Devi')).toEqual({ ok: true, released: 1 });
      expect(await payOut(own, december, 'Asha')).toEqual({ ok: true, released: 1 });
      expect((await givenOut()).map((one) => one.join(' ')).sort()).toEqual([`Asha ${DECEMBER}`, `Devi ${NOVEMBER}`, `Devi ${DECEMBER}`]);

      expect(await read(own, december)).toMatchObject({ status: 'PAID', paid: 'ALL', employeeCount: 2, netTotal: '43115.00' });
      // 18,000 twice, less 6,295 and 2,295.
      const rows = (await as(own, () => payroll.exportRun(own.hr, december))).content.toString('utf8').trim().split('\r\n');
      expect(rows).toHaveLength(3);
      expect(rows.find((row) => row.includes(',Devi,'))).toMatch(/,Devi,36000,8590,27410$/);
    });

    it('name a person once whose payslips are left', async () => {
      const { own, devi } = await late();
      const december = await finished(own, DECEMBER);
      await prisma.hrPayment.deleteMany({ where: { runId: december, employeeId: devi } });
      expect((await paymentsOf(own, december)).payslipsLeft).toEqual([{ id: devi, name: 'Devi', employeeCode: expect.any(String) }]);
    });

    it('are held as a whole by the hold of a month that is paid late, and it stands once after the run went back', async () => {
      const { own, devi } = await late();
      await type(own, devi, 'HOLD', null, NOVEMBER, { reason: 'Keys not returned' });
      const december = await runOf(own, DECEMBER);
      expect((await check(own, december)).lookAt.filter(({ code }) => code === 'HELD').map(({ name, text, link }) => [name, text, link])).toEqual([
        ['Devi', 'The salary will be held with that of November 2026: nothing of it is paid until somebody releases it.', `/hr/payroll/runs/${NOVEMBER}?part=Inputs&open=${devi}`],
      ]);
      await finish(own, december);
      expect(await paidLines(own, december)).toEqual(['Asha 15705.00 OPEN', 'Devi 31410.00 HELD']);
      expect(await paymentOf(own, december, 'Devi')).toMatchObject({ reason: 'Keys not returned' });
      await sendBack(own, december);
      expect(await liveHolds(devi)).toEqual(['2026-11 Keys not returned']);

      await finish(own, december);
      await as(own, async () => payments.release(own.hr, (await paymentOf(own, december, 'Devi')).id, { reason: 'Keys are back' }));
      await sendBack(own, december);
      expect(await liveHolds(devi)).toEqual([]);

      await finish(own, december);
      await as(own, async () => payments.hold(own.hr, (await paymentOf(own, december, 'Devi')).id, { reason: 'Laptop is missing', notPaidBy: [] }));
      await sendBack(own, december);
      expect(await liveHolds(devi)).toEqual(['2026-12 Laptop is missing']);
      await finish(own, december);
      expect(await paidLines(own, december)).toEqual(['Asha 15705.00 OPEN', 'Devi 31410.00 HELD']);
    });

    it('are not held by a month that another run has paid', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await type(own, asha, 'HOLD', null, NOVEMBER, { reason: 'Keys not returned' });
      expect(await paidLines(own, await finished(own, NOVEMBER))).toEqual(['Asha 15705.00 HELD']);
      at('2027-01-05');
      const december = await runOf(own, DECEMBER);
      expect((await check(own, december)).lookAt.filter(({ code }) => code === 'HELD')).toEqual([]);
      await finish(own, december);
      expect(await paidLines(own, december)).toEqual(['Asha 15705.00 OPEN']);
    });

    it('leave out whoever gets nothing, and the payslip of that person is still to be given out', async () => {
      const own = await payCompany();
      const [asha] = [await paid(own, 'Asha'), await paid(own, 'Bala')];
      await type(own, asha, 'UNPAID_DAYS', '30', NOVEMBER);
      const november = await finished(own, NOVEMBER);
      expect(await paidLines(own, november)).toEqual(['Bala 15705.00 OPEN']);
      expect((await paymentsOf(own, november)).payslipsLeft.map(({ name }) => name)).toEqual(['Asha']);
    });

    it('are not there for whoever may see nobody in the run', async () => {
      const own = await payCompany();
      const [asha, bala] = [await paid(own, 'Asha'), await paid(own, 'Bala')];
      const november = await finished(own, NOVEMBER);
      const { id } = await paymentOf(own, november, 'Asha');
      await hide(own, asha);
      expect((await paymentsOf(own, november, own.hr)).payments).toHaveLength(1);
      await hide(own, bala);
      const notThere = { status: 404, message: 'Payroll run not found' };
      for (const user of [own.hr, own.accountant]) expect(await refusedWith(paymentsOf(own, november, user))).toMatchObject(notThere);
      const asked = { ids: [id], how: 'CASH' as const, date: '2026-12-02', reference: null, fileId: null, notPaidBy: [], expectedTotal: '15705.00' };
      expect(await refusedWith(as(own, () => payments.record(own.hr, november, asked)))).toMatchObject(notThere);
      expect((await paymentsOf(own, november)).payments).toHaveLength(2);
      // Nor is the run itself, at any address, in the list and in the history.
      const listed = async (user: RequestUser) => (await as(own, () => payroll.listRuns(user, { types: 'ALL' }))).map((run) => run.id);
      const told = async (user: RequestUser) => (await as(own, () => history.list(user, { take: 100 }))).data.filter(({ runId }) => runId === november).length;
      for (const user of [own.hr, own.accountant]) {
        expect(await refusedWith(read(own, november, user))).toMatchObject(notThere);
        expect([await listed(user), await told(user)]).toEqual([[], 0]);
      }
      expect(await refusedWith(sendBack(own, november, own.hr))).toMatchObject(notThere);
      expect(await refusedWith(as(own, () => payslips.release(own.hr, november)))).toMatchObject(notThere);
      const again = await refusedWith(create(own, NOVEMBER));
      expect(again).toMatchObject({ status: 403, code: 'OWNER_ONLY', message: 'Only the Owner goes on with the payroll of November 2026.' });
      expect(JSON.stringify(again)).not.toContain(november);
      expect([await listed(own.owner), (await read(own, november)).id, (await told(own.owner)) > 0]).toEqual([[november], november, true]);
      // A run without any payslip hides nobody.
      const { id: december } = await create(own, DECEMBER);
      expect(await paymentsOf(own, december, own.hr)).toMatchObject({ payments: [], paid: 'NONE' });
      expect(await listed(own.hr)).toEqual([december]);
      // Nor does the check of the next run compare with it or name it.
      await paid(own, 'Chitra');
      await calculate(own, december);
      const ofHr = await check(own, december, own.hr);
      expect(ofHr).toMatchObject({ comparedWith: null, since: null });
      expect(JSON.stringify(ofHr)).not.toMatch(/not in the payroll/);
      const ofOwner = await check(own, december);
      expect(ofOwner).toMatchObject({ comparedWith: NOVEMBER, since: expect.any(String) });
      expect(JSON.stringify(ofOwner)).toMatch(/not in the payroll of November 2026/);
      await hide(own, asha, false);
      expect([await listed(own.hr), (await read(own, november, own.hr)).payslips.length, (await told(own.hr)) > 0]).toEqual([[december, november], 1, true]);
    });
  });

  it('the audit log, which others read, has no line about a step of a run that is not there for them', async () => {
    for (const isPaid of [true, false]) {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const november = await finished(own, NOVEMBER);
      if (isPaid) await payOut(own, november, 'Asha');
      await hide(own, asha);
      const lines = () => prisma.auditLog.count({ where: { companyId: own.companyId, entityId: november } });
      const before = await lines();
      if (isPaid) await as(own, () => payroll.exportRun(own.owner, november));
      else await sendBack(own, november);
      expect([isPaid, await lines()]).toEqual([isPaid, before]);
    }
  });

  describe('a month that is paid already', () => {
    it('arrears hold the month that they are for, also of a part that adds nothing to the wages for PF and ESI', async () => {
      const own = await payCompany(DECEMBER);
      at('2027-01-02');
      const asha = await paid(own, 'Asha', 12_000);
      const { id: rent } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'RENT', name: 'House rent', kind: 'HOUSE_RENT', wageGroup: 'ALLOWANCE' } });
      const since = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.create({ data: { companyId: own.companyId, employeeId: asha, componentId: rent, amount: 4_000, payType: 'MONTHLY', typedOn: since, createdAt: since, effectiveFrom: since } });
      const december = await finished(own, DECEMBER);
      await as(own, () => payroll.addStructureLine(own.owner, asha, { componentId: rent, amount: 6_000, effectiveFrom: '2026-12-01', reason: 'As agreed' }));
      const january = await finished(own, JANUARY);
      expect(linesOf(await read(own, january), asha)).toContain('Arrears for December 2026 2000.00');
      expect(await prisma.payslipStatutory.findFirst({ where: { payslip: { runId: january }, month: monthStart(DECEMBER) } })).toMatchObject({ wages: new Prisma.Decimal(0) });
      expect(await outcome(sendBack(own, december))).toBe('409 LATER_RUN_USES_IT');
      await sendBack(own, january);
      expect(await outcome(sendBack(own, december))).toBe('done');
    });

    it('too little comes as arrears with the next run, and the raise costs PF', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      at('2027-01-05');
      await finished(own, DECEMBER);
      at('2027-01-10');
      await raise(own, asha, 20_000, '2026-11-01');
      at('2027-02-02');
      const january = await runOf(own, JANUARY);
      const run = await read(own, january, own.accountant);
      expect(linesOf(run, asha)).toEqual([
        'Basic pay 20000.00', 'Arrears for November 2026 2000.00', 'Arrears for December 2026 2000.00', 'PF 2400.00', 'PF for November 2026 240.00', 'PF for December 2026 240.00', 'ESI 150.00',
      ]);
      expect(run).toMatchObject({ netTotal: '20970.00', payslips: [{ month: JANUARY, holdsMonth: true, wages: { full: '20000.00', counted: '20000.00' }, employer: { pf: '880.00', pension: '2000.00', insurance: '120.00', esi: '650.00' } }] });
      expect(run.payslips[0].lines[1]).toMatchObject({ source: 'ARREARS', month: NOVEMBER, detail: { should: '20000.00', paid: '18000.00', parts: [{ componentId: own.basic, amount: '2000.00' }] } });
      const rows = await prisma.payslipStatutory.findMany({ where: { payslip: { runId: january } }, orderBy: { month: 'asc' } });
      expect(rows.map(({ month, pfEmployee, esiEmployee }) => [month.toISOString().slice(0, 7), Number(pfEmployee), Number(esiEmployee)])).toEqual([[NOVEMBER, 240, 0], [DECEMBER, 240, 0], [JANUARY, 2_400, 150]]);
      await finish(own, january);
      expect(await paidLines(own, january)).toEqual(['Asha 20970.00 OPEN']);
      expect((await read(own, await runOf(own, FEBRUARY))).netTotal).toBe('17450.00');
    });

    /** November and December are finished, and then one day of November turns out to be unpaid. In December a court order takes all the room. `others`: who works here as well. */
    async function oneDay(...others: string[]) {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      for (const name of others) await paid(own, name);
      const november = await finished(own, NOVEMBER);
      at('2027-01-05');
      await type(own, asha, 'COURT_ORDER', '9000', DECEMBER);
      await type(own, asha, 'UNPAID_DAYS', '1', NOVEMBER);
      const december = await finished(own, DECEMBER);
      return { own, asha, november, december };
    }
    const overpaidOf = ({ companyId }: Own) => prisma.hrOwed.findMany({ where: { companyId, kind: 'OVERPAID' }, select: { amount: true, month: true, runId: true, parts: true } });

    it('too much is booked by the run that finds it, also when there is no room, and taken by the next one', async () => {
      const { own, asha, december } = await oneDay();
      expect(await overpaidOf(own)).toEqual([{ amount: new Prisma.Decimal(600), month: monthStart(NOVEMBER), runId: december, parts: [{ componentId: own.basic, kind: 'BASIC', name: 'Basic pay', amount: '600.00' }] }]);
      expect(await owedBy(own, own.hr)).toMatchObject([{ kind: 'OVERPAID', month: NOVEMBER, left: '600.00', monthlyCut: null, nextCut: null, canSkip: [], givenOn: null, moves: [] }]);
      const line = await prisma.payslipLine.findFirstOrThrow({ where: { payslip: { runId: december }, kind: 'OVERPAID' }, include: { owed: true } });
      expect([line.amount.toNumber(), line.owed?.amount.toNumber()]).toEqual([0, 600]);
      at('2027-02-02');
      const january = await finished(own, JANUARY);
      expect(linesOf(await read(own, january), asha).at(-1)).toBe('Overpaid in November 2026 600.00');
      expect(await paidLines(own, january)).toEqual(['Asha 15105.00 OPEN']);
      expect(await overpaidOf(own)).toHaveLength(1);
      expect((await read(own, await runOf(own, FEBRUARY))).netTotal).toBe('15705.00');
    });

    it('goes back only after the run that stands on it, and then everything comes again as it was', async () => {
      const { own, november, december } = await oneDay();
      expect(await refusedWith(sendBack(own, november))).toMatchObject({ status: 409, code: 'LATER_RUN_USES_IT', details: { run: { id: december, month: DECEMBER, ownerOnly: false } } });
      const booked = await overpaidOf(own);
      await sendBack(own, december);
      expect(await overpaidOf(own)).toEqual([]);
      expect(await prisma.payslip.count({ where: { runId: december, holdsMonth: { not: null } } })).toBe(0);
      await calculate(own, december);
      await finish(own, december);
      expect(await overpaidOf(own)).toEqual(booked);
      await sendBack(own, december);
      expect(await outcome(sendBack(own, november))).toBe('done');
    });

    it('does not go back once somebody was paid from it, and that is said before everything else', async () => {
      const { own, november, december } = await oneDay('Bala');
      await payOut(own, november, 'Asha');
      expect(await refusedWith(sendBack(own, november))).toMatchObject({ status: 409, code: 'PAYMENTS_STARTED' });
      await undo(own, november, 'Asha');
      expect(await refusedWith(sendBack(own, november))).toMatchObject({ code: 'LATER_RUN_USES_IT', message: expect.stringMatching(/Send that run back first\.$/) });
      await payOut(own, december, 'Asha');
      expect(await refusedWith(sendBack(own, november))).toMatchObject({ code: 'LATER_RUN_USES_IT', message: expect.stringMatching(/Somebody was paid from that run, so it has to stay, and this one too\. If that was recorded by mistake, say so at the payment there first\.$/) });
      // Also before what was paid back outside payroll.
      const [{ id }] = await owedBy(own);
      await inCash(own, id, '200');
      expect(await outcome(sendBack(own, december))).toBe('409 PAYMENTS_STARTED');
    });

    it('does not go back while something was paid back of what it found, until that is taken back', async () => {
      const { own, december } = await oneDay();
      const [{ id }] = await owedBy(own);
      const { moves } = await inCash(own, id, '200');
      expect(await refusedWith(sendBack(own, december))).toMatchObject({ status: 409, code: 'OWED_PAID_BACK', message: '₹200 of what this run found was already paid back or given up. Take that back on the page Advances first.' });
      await takeBack(own, id, moves[0].id!);
      await sendBack(own, december);
      expect(await prisma.hrOwedPayment.count({ where: { companyId: own.companyId } })).toBe(0);
      await calculate(own, december);
      await finish(own, december);
      expect(await owedBy(own)).toMatchObject([{ amount: '600.00', left: '600.00', moves: [] }]);
      expect((await story(own)).map(({ action }) => action)).toEqual(expect.arrayContaining(['PAY_OWED_PAID_BACK', 'PAY_OWED_TAKEN_BACK']));
    });

    it('an approved month stands for each later run that has settled something of the same earlier one', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      at('2027-01-05');
      await raise(own, asha, 19_000, '2026-11-01');
      const december = await finished(own, DECEMBER);
      at('2027-02-02');
      await raise(own, asha, 20_000, '2026-11-01');
      const january = await finished(own, JANUARY);
      expect(await refusedWith(sendBack(own, december))).toMatchObject({ code: 'LATER_RUN_USES_IT', details: { run: { id: january } } });
      // The earlier one of the two stops nothing.
      expect(await outcome(sendBack(own, january))).toBe('done');
      expect(await outcome(sendBack(own, december))).toBe('done');
    });

    it('a number that is put right in the moment in which its run goes back counts in one of the two', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const november = await finished(own, NOVEMBER);
      for (const round of FIVE_TIMES) {
        const answers = await both(() => type(own, asha, 'UNPAID_DAYS', String(round), NOVEMBER), () => sendBack(own, november));
        expect([round, answers]).toEqual([round, ['done', 'done']]);
        await calculate(own, november);
        expect((await read(own, november)).grossTotal).toBe(`${18_000 - 600 * round}.00`);
        await finish(own, november);
      }
    });
  });

  describe('the Owner\'s own runs', () => {
    /** Farid's January was in the own run, and he is shown again. */
    async function shownAgain() {
      const own = await payCompany(JANUARY);
      at('2027-02-02');
      const [asha, farid] = [await paid(own, 'Asha'), await paid(own, 'Farid', 40_000, { esi: 'OUT' })];
      await hide(own, farid);
      const ownRun = await finished(own, JANUARY, true);
      await finished(own, JANUARY);
      at('2027-03-02');
      await hide(own, farid, false);
      return { own, asha, farid, ownRun };
    }

    it('arrears of a month of the own run come with the own run alone, and nobody else reads of them', async () => {
      const { own, farid, ownRun } = await shownAgain();
      await raise(own, farid, 42_000, '2027-01-01');
      const ofHr = await runOf(own, FEBRUARY);
      expect(linesOf(await read(own, ofHr, own.hr), farid)).toEqual(['Basic pay 42000.00', 'PF 3000.00']);
      const second = await runOf(own, FEBRUARY, true);
      const run = await read(own, second);
      expect(run.payslips).toMatchObject([{ employeeId: farid, month: FEBRUARY, holdsMonth: false, net: '2000.00', facts: null, wages: null, lines: [{ name: 'Arrears for January 2027', month: JANUARY }] }]);
      expect(await check(own, second)).toMatchObject({ mustFix: [], lookAt: [] });
      await finish(own, second);
      expect(await read(own, second)).toMatchObject({ status: 'APPROVED', payslips: [{ facts: null }] });
      expect(await paidLines(own, second)).toEqual(['Farid 2000.00 OPEN']);
      await finish(own, ofHr);
      for (const user of [own.hr, own.accountant, own.admin]) {
        const told = [await as(own, () => payroll.listRuns(user, { types: 'ALL' })), await read(own, ofHr, user), await owedBy(own, user), await as(own, () => inputs.list(user, FEBRUARY)), await as(own, () => history.list(user, { take: 100 }))];
        expect(JSON.stringify(told)).not.toMatch(new RegExp(`${ownRun}|${second}|44000\\.00|"2000\\.00"`));
      }
      expect(await outcome(create(own, MARCH, true))).toBe('409 NOBODY_HIDDEN');
      expect(linesOf(await read(own, await runOf(own, MARCH)), farid)).toEqual(['Basic pay 42000.00', 'PF 3000.00']);
    });

    it('arrears that the Owner holds by hand stay held in the own run alone once it goes back, and never stop the salary in the run of HR', async () => {
      const { own, farid } = await shownAgain();
      await raise(own, farid, 42_000, '2027-01-01');
      const second = await runOf(own, FEBRUARY, true);
      await finish(own, second);
      const { id } = await prisma.hrPayment.findFirstOrThrow({ where: { runId: second, employeeId: farid } });
      await prisma.hrPayment.update({ where: { id }, data: { state: 'HELD', reason: 'Still disputed', changedById: own.owner.id } });
      await sendBack(own, second);
      const holds = () => prisma.hrPayInput.findMany({ where: { employeeId: farid, kind: 'HOLD', takenOutAt: null } });
      expect(await holds()).toMatchObject([{ month: monthStart(FEBRUARY), runId: second, reason: 'Still disputed', enteredById: own.owner.id }]);
      // The next approval holds them again, and going back once more adds no other hold.
      await calculate(own, second);
      await finish(own, second);
      expect(await paidLines(own, second)).toEqual(['Farid 2000.00 HELD']);
      await sendBack(own, second);
      const [hold, ...others] = await holds();
      expect(others).toEqual([]);

      const ofHr = await runOf(own, FEBRUARY);
      expect((await personIn(own, farid, FEBRUARY)).inputs).toEqual([]);
      expect((await check(own, ofHr, own.hr)).lookAt.filter(({ code }) => code === 'HELD')).toEqual([]);
      expect(await outcome(as(own, () => inputs.takeOut(own.hr, hold.id)))).toBe('404');
      for (const user of [own.hr, own.accountant, own.admin]) {
        const told = [await as(own, () => inputs.list(user, FEBRUARY)), await check(own, ofHr, user), await as(own, () => history.list(user, { take: 100 }))];
        expect(JSON.stringify(told)).not.toMatch(new RegExp(`disputed|${second}|${hold.id}`));
      }
      await finish(own, ofHr);
      expect(await paidLines(own, ofHr)).toContain('Farid 39000.00 OPEN');

      expect(await outcome(as(own, () => inputs.takeOut(own.owner, hold.id)))).toBe('done');
      await calculate(own, second);
      await finish(own, second);
      expect(await paidLines(own, second)).toEqual(['Farid 2000.00 OPEN']);
    });

    it('a hold that HR typed stops the arrears in the own run as well, and is still there for the salary when that run goes back', async () => {
      const { own, farid } = await shownAgain();
      await raise(own, farid, 42_000, '2027-01-01');
      const second = await finished(own, FEBRUARY, true);
      expect(await paidLines(own, second)).toEqual(['Farid 2000.00 OPEN']);
      await type(own, farid, 'HOLD', null, FEBRUARY, { reason: 'Keys not returned' });
      // The payment was open because the hold came later, and not because somebody released it.
      await sendBack(own, second);
      expect(await liveHolds(farid)).toEqual(['2027-02 Keys not returned']);
      expect((await check(own, second)).lookAt.map(({ code, name, text, link }) => [code, name, text, link])).toEqual([
        ['HELD', 'Farid', 'The salary will be held: it is not paid until somebody releases it.', `/hr/payroll/runs/${FEBRUARY}?part=Inputs&open=${farid}`],
      ]);
      await finish(own, second);
      expect(await paidLines(own, second)).toEqual(['Farid 2000.00 HELD']);
      // What the Owner releases are the arrears alone.
      await as(own, async () => payments.release(own.owner, (await paymentOf(own, second, 'Farid')).id, { reason: 'Only the arrears' }));
      await sendBack(own, second);
      expect(await liveHolds(farid)).toEqual(['2027-02 Keys not returned']);
      expect(await paidLines(own, await finished(own, FEBRUARY))).toEqual(['Asha 15705.00 OPEN', 'Farid 39000.00 HELD']);
    });

    it('arrears that the Owner holds by hand hold no salary in the run of HR, who reads nothing of it', async () => {
      const { own, farid } = await shownAgain();
      await raise(own, farid, 42_000, '2027-01-01');
      const second = await finished(own, FEBRUARY, true);
      await as(own, async () => payments.hold(own.owner, (await paymentOf(own, second, 'Farid')).id, { reason: 'Arrears still disputed', notPaidBy: [] }));
      await sendBack(own, second);
      expect(await liveHolds(farid)).toEqual([]);
      const ofHr = await finished(own, FEBRUARY);
      expect(await paidLines(own, ofHr)).toEqual(['Asha 15705.00 OPEN', 'Farid 39000.00 OPEN']);
      const told = [await typedIn(own, FEBRUARY), await read(own, ofHr, own.hr), await story(own, own.hr)];
      expect(JSON.stringify(told)).not.toMatch(/disputed/);
    });

    it('pay that was too much in a month of the own run is told to the Owner, because no run takes it back', async () => {
      const { own, farid } = await shownAgain();
      expect(await outcome(type(own, farid, 'UNPAID_DAYS', '1', JANUARY))).toBe('409 RUN_NOT_DRAFT');
      await type(own, farid, 'UNPAID_DAYS', '1', JANUARY, { user: own.owner });
      // 40,000 ÷ 31.
      expect(await personIn(own, farid, JANUARY, own.owner, true)).toMatchObject({ state: 'APPROVED', changedAfter: true, collectOutside: '1290.32' });
      expect(await outcome(create(own, FEBRUARY, true))).toBe('409 NOBODY_HIDDEN');
      expect(linesOf(await read(own, await runOf(own, FEBRUARY)), farid)).toEqual(['Basic pay 40000.00', 'PF 3000.00']);
      expect((await typedIn(own, JANUARY)).map(({ employee }) => employee.name)).toEqual(['Asha']);
      expect(await personIn(own, farid, FEBRUARY)).not.toHaveProperty('collectOutside');
    });

    it('a month for which the Owner never had a run comes with the next run of HR once somebody is shown again', async () => {
      const own = await payCompany(JANUARY);
      at('2027-02-02');
      await paid(own, 'Asha');
      const farid = await paid(own, 'Farid', 40_000, { esi: 'OUT' });
      await hide(own, farid);
      await finished(own, JANUARY);
      await hide(own, farid, false);
      expect(await personIn(own, farid, JANUARY)).toMatchObject({ state: 'NOT_PAID' });
      expect(await outcome(create(own, JANUARY, true))).toBe('409 NOBODY_HIDDEN');
      at('2027-03-02');
      const february = await finished(own, FEBRUARY);
      expect(slipsOf(await read(own, february, own.hr))).toEqual(['Asha 2027-02 15705.00', 'Farid 2027-01 37000.00', 'Farid 2027-02 37000.00']);
      expect(slipsOf(await read(own, await runOf(own, MARCH)))).toEqual(['Asha 2027-03 15705.00', 'Farid 2027-03 37000.00']);
    });

    it('where an own run had a part in it, others read the arrears without what was paid', async () => {
      const own = await payCompany(JANUARY);
      at('2027-02-02');
      const farid = await paid(own, 'Farid', 18_000);
      await finished(own, JANUARY);
      await hide(own, farid);
      at('2027-03-02');
      await raise(own, farid, 20_000, '2027-01-01');
      await finished(own, FEBRUARY, true);
      await hide(own, farid, false);
      at('2027-04-02');
      await raise(own, farid, 20_500, '2027-01-01');
      const march = await runOf(own, MARCH);
      const [toOwner, toHr] = [await read(own, march), await read(own, march, own.hr)].map(({ payslips: [{ lines }] }) => lines.filter(({ month }) => month === JANUARY).map(({ name, amount, detail }) => [name, amount, detail]));
      expect(toOwner).toMatchObject([['Arrears for January 2027', '500.00', { should: '20500.00', paid: '20000.00' }], ['PF for January 2027', '60.00', { wages: '20500.00', before: '2400.00' }]]);
      expect(toHr).toMatchObject([['Arrears for January 2027', '500.00', { should: null, paid: null, withOwners: true }], ['PF for January 2027', '60.00', { wages: null, before: null }]]);
    });
  });

  describe('somebody whom the payroll did not owe a month', () => {
    it('who had left and came back is asked for the days, and paid by itself for none', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await paid(own, 'Bala');
      await finished(own, NOVEMBER);
      await prisma.hrLastDay.create({ data: { companyId: own.companyId, employeeId: asha, day: parseDay('2026-11-30'), kind: 'RESIGNED', enteredAt: new Date('2026-12-02T06:00:00Z'), takenBackById: own.hr.id, takenBackAt: new Date('2027-02-01T06:00:00Z'), takenBackReason: 'Stays' } });
      at('2027-02-02');
      const december = await runOf(own, DECEMBER);
      const askedOf = async (user: RequestUser) => (await check(own, december, user)).mustFix.map(({ code, text }) => [code, text]);
      expect(await askedOf(own.hr)).toEqual([['SAY_DAYS', 'Asha had left on 30 November 2026, and that was taken back on 1 February 2027. 1 to 31 December 2026 lie after it. Type the unpaid days: 31 when none of these was worked, 0 when all were.']]);
      expect(await askedOf(own.accountant)).toEqual([['SAY_DAYS', 'Say whether December 2026 is paid for Asha: type the unpaid days.']]);
      await type(own, asha, 'UNPAID_DAYS', '31', DECEMBER);
      await calculate(own, december);
      expect(slipsOf(await read(own, december))).toEqual(['Asha 2026-12 0.00', 'Bala 2026-12 15705.00']);
      await finish(own, december);
      await type(own, asha, 'UNPAID_DAYS', '0', JANUARY);
      expect(slipsOf(await read(own, await runOf(own, JANUARY)))).toEqual(['Asha 2027-01 15705.00', 'Bala 2027-01 15705.00']);
    });

    it('nor whoever was marked as not paid through payroll, for the months of the mark', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await paid(own, 'Bala');
      const mark = async (notPaidFrom: string | null) => {
        const { version } = await as(own, () => pay.of(own.hr, asha));
        await as(own, () => pay.setFacts(own.hr, asha, { version, disabilityFrom: null, notPaidFrom, notPaidReason: notPaidFrom && 'Partner' }));
      };
      await mark(NOVEMBER);
      await finished(own, NOVEMBER);
      at('2027-01-03');
      await mark(null);
      const december = await runOf(own, DECEMBER);
      expect((await read(own, december, own.hr)).notCalculated).toMatchObject([{ employeeId: asha, reason: 'SAY_DAYS', text: expect.stringMatching(/^November 2026: Asha was not paid through payroll from November 2026 on/) }]);
      expect(JSON.stringify((await read(own, december, own.accountant)).notCalculated)).not.toMatch(/not paid through payroll/);
      for (const month of [NOVEMBER, DECEMBER]) await type(own, asha, 'UNPAID_DAYS', month === NOVEMBER ? '30' : '31', month);
      await calculate(own, december);
      expect(slipsOf(await read(own, december))).toEqual(['Asha 2026-11 0.00', 'Asha 2026-12 0.00', 'Bala 2026-12 15705.00']);
    });

    it('nor somebody without a joining day before they were added here', async () => {
      const own = await payCompany();
      await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      at('2027-01-05');
      await finished(own, DECEMBER);
      await paid(own, 'Bala', 18_000, { joiningDate: null, createdAt: new Date('2027-01-05T06:00:00Z') });
      expect(slipsOf(await read(own, await runOf(own, JANUARY)))).toEqual(['Asha 2027-01 15705.00', 'Bala 2027-01 15705.00']);
    });
  });

  describe('what can be typed for the month of a person', () => {
    it('goes by how far the month is for them', async () => {
      const own = await payCompany();
      const [asha, bala] = [await paid(own, 'Asha'), await paid(own, 'Bala')];
      await type(own, bala, 'LEAVE_OUT', null, NOVEMBER);
      expect(await refusedWith(type(own, bala, 'LEAVE_OUT', null, NOVEMBER))).toMatchObject({ status: 409, code: 'ALREADY_TYPED', message: 'Bala is left out of November 2026 already.' });
      const answers = async (employeeId: string, month: string) => {
        const said: string[] = [];
        for (const [kind, value] of [['COURT_ORDER', '5'], ['UNPAID_DAYS', '1'], ['LEAVE_OUT', null]] as const) said.push(await outcome(type(own, employeeId, kind, value, month)));
        return [(await personIn(own, employeeId, month)).state, ...said];
      };
      const november = await runOf(own, NOVEMBER);
      expect(await answers(asha, DECEMBER)).toEqual(['OPEN', 'done', 'done', 'done']);
      await review(own, november);
      const closed = '409 RUN_NOT_DRAFT';
      expect(await answers(asha, NOVEMBER)).toEqual(['IN_REVIEW', closed, closed, closed]);
      expect(await answers(bala, NOVEMBER)).toEqual(['NOT_PAID', 'done', 'done', closed]);
      await approve(own, november);
      expect(await answers(asha, NOVEMBER)).toEqual(['APPROVED', closed, 'done', closed]);
      expect(await personIn(own, asha, NOVEMBER)).toMatchObject({ changedAfter: true, employedDays: 30 });
      expect((await story(own)).find(({ changes }) => changes.some(({ field }) => field === 'afterApproval'))).toMatchObject({
        action: 'PAY_INPUT_ADDED', employee: { id: asha }, changes: [{ field: 'month', to: NOVEMBER }, { field: 'unpaidDays', to: '1' }, { field: 'afterApproval', to: 'true' }],
      });
    });

    it('a number of a paid month goes by the days that its payslip counts, and 0 is one', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000, { exitDate: parseDay('2026-11-10') });
      await finished(own, NOVEMBER);
      await prisma.employee.update({ where: { id: asha }, data: { exitDate: null } });
      expect((await refusedWith(type(own, asha, 'UNPAID_DAYS', '11', NOVEMBER))).message).toBe('Type 0 to 10 days, whole or half. Asha works here on 10 days of November 2026.');
      expect(await type(own, asha, 'UNPAID_DAYS', '0', NOVEMBER)).toMatchObject({ number: '0' });
    });

    it('PF that was missed is typed once for two months that the next run pays together', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await paid(own, 'Bala');
      const cover = (pf: 'OUT' | 'PF_AND_PENSION') => prisma.hrPfCover.updateMany({ where: { employeeId: asha }, data: { cover: pf, proposed: 'PF_AND_PENSION' } });
      await cover('OUT');
      await finished(own, NOVEMBER);
      await cover('PF_AND_PENSION');
      at('2027-02-02');
      const missed = (month: string) => type(own, asha, 'PF_MISSED', null, month, { missedMonth: NOVEMBER, paidBy: 'COMPANY', consentReference: null });
      await missed(DECEMBER);
      await type(own, asha, 'LEAVE_OUT', null, DECEMBER);
      expect((await personIn(own, asha, JANUARY)).missedPf).toHaveLength(1);
      await finished(own, DECEMBER);
      expect((await personIn(own, asha, JANUARY)).missedPf).toEqual([]);
      expect(await refusedWith(missed(JANUARY))).toMatchObject({ status: 409, code: 'ALREADY_TYPED', message: 'PF of November 2026 is typed for December 2026 already, and that month is not paid yet. Take it out there first.' });
      const run = await read(own, await runOf(own, JANUARY));
      expect(linesOf(run, asha).filter((line) => line.startsWith('PF of'))).toEqual(['PF of November 2026 0.00']);
    });

    it('what the Owner types for hidden pay in a month that the run of HR holds is told to nobody else, also later', async () => {
      const own = await payCompany();
      const [, farid] = [await paid(own, 'Asha'), await paid(own, 'Farid', 40_000, { esi: 'OUT' })];
      await finished(own, NOVEMBER);
      await hide(own, farid);
      const typed = await type(own, farid, 'UNPAID_DAYS', '3', NOVEMBER, { user: own.owner, reason: 'Was away' });
      await as(own, () => inputs.takeOut(own.owner, typed.id));
      const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_INPUT' }, orderBy: { createdAt: 'asc' }, select: { entityId: true, newValues: true } });
      expect(logged).toEqual([{ entityId: farid, newValues: { event: 'PAY_INPUT_ADDED' } }, { entityId: farid, newValues: { event: 'PAY_INPUT_TAKEN_OUT' } }]);
      await hide(own, farid, false);
      const told = async (user: RequestUser) => (await story(own, user)).filter(({ action }) => action.startsWith('PAY_INPUT')).length;
      expect([await told(own.owner), await told(own.hr), await told(own.accountant)]).toEqual([2, 0, 0]);
    });

    it('why somebody is left out is told to the Owner and HR alone', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await type(own, asha, 'LEAVE_OUT', null, NOVEMBER, { reason: 'Under inquiry' });
      const november = await runOf(own, NOVEMBER);
      const told = async (user: RequestUser) => JSON.stringify([await as(own, () => inputs.list(user, NOVEMBER)), await check(own, november, user), await story(own, user)]);
      for (const user of [own.owner, own.hr]) expect(await told(user)).toContain('Under inquiry');
      for (const user of [own.accountant, own.admin]) {
        expect(await told(user)).not.toContain('Under inquiry');
        expect((await check(own, november, user)).lookAt).toMatchObject([{ code: 'LEFT_OUT', text: 'Left out of this run. November 2026 comes with the next run.' }]);
      }
    });

    it('says of somebody who has left whether a monthly run still has a month of theirs', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha', 18_000, { exitDate: parseDay('2026-12-20'), status: 'ON_NOTICE' });
      await give(own, asha, { amount: '9000', monthlyCut: '3000' });
      const told = async () => {
        const [{ lastDay, inMonthlyRun, nextCut, noRun }] = await owedBy(own, own.hr);
        const inputsOf = await personIn(own, asha, DECEMBER);
        expect([inputsOf.lastDay, inputsOf.inMonthlyRun]).toEqual([lastDay, inMonthlyRun]);
        return [lastDay, inMonthlyRun, nextCut, noRun];
      };
      expect(await told()).toEqual([null, undefined, DECEMBER, false]);
      at('2027-01-05');
      expect(await told()).toEqual(['2026-12-20', true, DECEMBER, false]);
      await finished(own, NOVEMBER);
      await finished(own, DECEMBER);
      // A leaver run is still to come, and then nothing is.
      expect(await told()).toEqual(['2026-12-20', false, null, false]);
      const { id: last } = await as(own, () => payroll.createRun(own.hr, { type: 'LEAVER', employeeIds: [asha], key: randomUUID() }));
      const forRun = { employeeId: asha, month: DECEMBER, runId: last, reason: 'As told' };
      await as(own, () => inputs.add(own.hr, { ...forRun, kind: 'LEAVE_DAYS', number: '0', replaces: null, key: randomUUID() }));
      await as(own, () => inputs.add(own.hr, { ...forRun, kind: 'GRATUITY', amount: '100', key: randomUUID() }));
      await calculate(own, last);
      await finish(own, last);
      expect(await told()).toEqual(['2026-12-20', false, null, true]);
    });
  });

  describe('advances', () => {
    it('within two months of pay and a third of it a month, from a month that is not paid yet', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      const limits = (givenOn: string) => as(own, () => advances.limits(own.hr, asha, givenOn));
      expect(await limits('2026-11-20')).toEqual({ fullMonth: '18000.00', open: '0.00', most: '36000.00', mostCut: '6000.00', cuts: 12, firstCuts: [DECEMBER, JANUARY], inBooks: false });
      // The month in which it is given is the first that can take it.
      expect((await limits('2027-01-20')).firstCuts).toEqual([JANUARY, FEBRUARY]);
      const wrong = async (more: Given) => { const { details, message } = await refusedWith(give(own, asha, more)); return [details?.field, message]; };
      expect(await wrong({ amount: '36001' })).toEqual(['amount', 'At most ₹36,000: all open advances together may be two months of pay.']);
      expect(await wrong({ amount: '36000', monthlyCut: '6001' })).toEqual(['monthlyCut', 'At most ₹6,000 a month, one third of the pay.']);
      expect(await wrong({ amount: '36000', monthlyCut: '2999.99' })).toEqual(['monthlyCut', 'At least ₹3,000 a month, so that it is paid back within 12 months.']);
      expect(await wrong({ firstCut: NOVEMBER })).toEqual(['firstCut', 'Choose the month from the list.']);
      expect(await wrong({ firstCut: FEBRUARY })).toEqual(['firstCut', 'Choose the month from the list.']);
      expect(await wrong({ givenOn: '2026-12-03' })).toEqual(['givenOn', 'Choose today or an earlier day.']);
      expect(await wrong({ givenOn: '2024-03-03' })).toEqual(['givenOn', 'Asha joined on 4 March 2024. Choose that day or a later one.']);
      const sent = { key: randomUUID(), amount: '10000' };
      const first = await give(own, asha, sent);
      expect(first).toMatchObject({
        kind: 'ADVANCE', month: null, part: null, givenOn: '2026-12-02', fromBefore: false, amount: '10000.00', left: '10000.00', taken: '0.00', paidBack: '0.00', givenUp: '0.00', monthlyCut: '2000.00', firstCut: DECEMBER, nextCut: DECEMBER,
        skipped: [], reason: 'School fees', version: 1, mayChange: true, lastDay: null, moves: [],
      });
      expect(first.canSkip).toHaveLength(12);
      expect(await give(own, asha, sent)).toEqual(first);
      for (const other of [{ amount: '10001' }, { firstCut: JANUARY }, { monthlyCut: '2500' }]) expect([other, await outcome(give(own, asha, { ...sent, ...other }))]).toEqual([other, '409 KEY_USED']);
      expect((await limits('2026-12-02')).most).toBe('26000.00');
      expect((await give(own, asha, { givenOn: '2026-10-05', amount: '1000', monthlyCut: '1000' })).fromBefore).toBe(true);
      expect(await prisma.hrOwnerAlert.findMany({ where: { companyId: own.companyId, history: { action: 'PAY_ADVANCE_GIVEN' } }, select: { kind: true, marked: true } })).toEqual([{ kind: 'PAY', marked: true }, { kind: 'PAY', marked: true }]);
      await prisma.employeeSalaryStructureLine.deleteMany({ where: { employeeId: asha } });
      expect(await refusedWith(limits('2026-12-02'))).toMatchObject({ status: 409, code: 'NO_PAY', message: 'No pay is set for Asha, so nobody can say how much an advance may be.' });
    });

    it('each run takes the cut, what comes back in cash counts, and a month can be skipped', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      const { id } = await give(own, asha);
      at('2027-01-05');
      const december = await finished(own, DECEMBER);
      expect(linesOf(await read(own, december), asha).at(-1)).toBe('Advance of 2 December 2026 2000.00');
      expect(await inCash(own, id, '1500')).toMatchObject({ taken: '2000.00', paidBack: '1500.00', left: '2500.00', nextCut: JANUARY, version: 1 });
      expect((await refusedWith(inCash(own, id, '2500.01'))).message).toBe('At most ₹2,500 is left.');
      expect(await outcome(inCash(own, id, '1', { paidOn: '2027-01-06' }))).toBe('400 paidOn');
      expect(await outcome(inCash(own, id, '1', { paidOn: '2026-12-01' }))).toBe('400 paidOn');
      expect(await outcome(as(own, () => advances.payBack(own.hr, id, { amount: '1', paidOn: '2027-01-05', how: 'UPI', reference: '', key: randomUUID() })))).toBe('400 reference');

      const change = (monthlyCut: string, skipped: string[], version: number) => as(own, () => advances.change(own.hr, id, { monthlyCut, skipped, reason: 'Little pay', version }));
      expect(await change('2000.00', [JANUARY], 1)).toMatchObject({ skipped: [JANUARY], nextCut: FEBRUARY, version: 2, canSkip: expect.arrayContaining([JANUARY, FEBRUARY]) });
      expect(await outcome(change('2000', [], 1))).toBe('409 CHANGED_MEANWHILE');
      expect((await refusedWith(change('2000', [DECEMBER, JANUARY], 2))).details).toMatchObject({ field: 'skipped' });
      expect(await outcome(change('6001', [JANUARY], 2))).toBe('400 monthlyCut');
      // 2,500 at 300 are nine cuts, and ten months are left without January.
      expect(await change('300', [JANUARY], 2)).toMatchObject({ monthlyCut: '300.00', version: 3 });
      at('2027-02-02');
      expect(linesOf(await read(own, await finished(own, JANUARY)), asha)).toEqual(['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00']);
      // A month that is paid stays skipped, and does not stand in the way.
      expect(await change('500', [JANUARY], 3)).toMatchObject({ monthlyCut: '500.00', skipped: [JANUARY] });
      expect((await owedBy(own))[0].canSkip).not.toContain(JANUARY);
      expect((await refusedWith(change('500', [], 4))).message).toBe('Choose months from the list: one that is paid already cannot change.');
      expect((await story(own)).filter(({ action }) => action === 'PAY_ADVANCE_CHANGED').map(({ changes, reason }) => [changes, reason]).at(-1)).toEqual([[{ field: 'skipped', from: null, to: JANUARY }], 'Little pay']);
    });

    it('a run in review keeps the cut that it took, and the next one goes by the new plan', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      const sent = { key: randomUUID() };
      const { id } = await give(own, asha, sent);
      at('2027-01-05');
      const december = await runOf(own, DECEMBER);
      await review(own, december);
      const change = (monthlyCut: string, version: number) => as(own, () => advances.change(own.hr, id, { monthlyCut, skipped: [], reason: 'Little pay', version }));
      await change('1000', 1);
      expect(await read(own, december)).toMatchObject({ status: 'REVIEW', outOfDate: false });
      expect(await check(own, december)).toMatchObject({ upToDate: true });
      // The same request once more still finds what it made.
      expect(await give(own, asha, sent)).toMatchObject({ id, monthlyCut: '1000.00' });
      await approve(own, december);
      expect(linesOf(await read(own, december), asha).at(-1)).toBe('Advance of 2 December 2026 2000.00');
      expect(linesOf(await read(own, await runOf(own, JANUARY)), asha).at(-1)).toBe('Advance of 2 December 2026 1000.00');
    });

    it('a closed advance opens again only within the limit, once another one was given or opened again since', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      const most = { amount: '36000', monthlyCut: '3000' };
      const first = await give(own, asha, most);
      const [{ id: closing }] = (await close(own, first.id, 'MISTAKE')).moves;
      const second = await give(own, asha, most);
      const tooMuch = {
        status: 409, code: 'OVER_THE_LIMIT', message: 'Asha has another open advance since then. With this one open again it would be ₹72,000 together, and at most ₹36,000 may be open.',
      };
      expect(await refusedWith(takeBack(own, first.id, closing!))).toMatchObject(tooMuch);
      const [{ id: later }] = (await close(own, second.id, 'MISTAKE')).moves;
      expect(await takeBack(own, first.id, closing!)).toMatchObject({ left: '36000.00' });
      // The first one was made before the second was closed, and is open again only since.
      expect(await refusedWith(takeBack(own, second.id, later!))).toMatchObject(tooMuch);
      // The same when the first one is open again because money did not come back after all.
      const { moves } = await inCash(own, first.id, '36000');
      expect(await takeBack(own, second.id, later!)).toMatchObject({ left: '36000.00' });
      const [{ id: last }] = (await close(own, second.id, 'MISTAKE')).moves.filter(({ takenBack }) => !takenBack);
      expect(await takeBack(own, first.id, moves.find(({ what, takenBack }) => what === 'PAID_BACK' && !takenBack)!.id!)).toMatchObject({ left: '36000.00' });
      expect(await refusedWith(takeBack(own, second.id, last!))).toMatchObject(tooMuch);
    });

    it('the rest is given up as it was shown, a mistake is one only while nothing was taken, and both come back', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      const { id } = await give(own, asha);
      const mistake = await close(own, id, 'MISTAKE');
      expect(mistake).toMatchObject({ left: '0.00', givenUp: '6000.00', nextCut: null, canSkip: [], moves: [{ what: 'MISTAKE', amount: '6000.00', how: null, reason: 'As agreed', by: 'Meena', takenBack: null }] });
      expect([await outcome(inCash(own, id, '1')), await outcome(close(own, id, 'GIVEN_UP', '0.01'))]).toEqual(['409 NOTHING_LEFT', '409 NOTHING_LEFT']);
      expect(await owedBy(own, own.hr, 'open')).toEqual([]);
      const [{ id: closing }] = mistake.moves;
      expect(await takeBack(own, id, closing!)).toMatchObject({ left: '6000.00', moves: [{ takenBack: { by: 'Meena', reason: 'Typed twice' } }] });
      // Asked for twice it is done once.
      await takeBack(own, id, closing!);
      at('2027-01-05');
      const december = await runOf(own, DECEMBER);
      await review(own, december);
      // Not taken for good yet: the run can still go back.
      const inReview = expect.stringMatching(/^₹2,000 of this advance is cut by the run for December 2026, which is not approved yet\. Send that run back to draft first\./);
      expect(await refusedWith(close(own, id, 'MISTAKE'))).toMatchObject({ status: 409, code: 'ALREADY_USED', message: inReview });
      await approve(own, december);
      expect((await owedBy(own))[0].moves.at(-1)).toMatchObject({ what: 'TAKEN', run: { id: december, isApproved: true } });
      expect((await refusedWith(close(own, id, 'MISTAKE')))).toMatchObject({ code: 'ALREADY_USED', message: 'Something was taken for this advance already. Give up the rest instead.' });
      await inCash(own, id, '500');
      expect(await refusedWith(close(own, id, 'GIVEN_UP', '4000.00'))).toMatchObject({ status: 409, code: 'CHANGED_MEANWHILE', message: 'Something was taken or paid back meanwhile. Look at it once more.' });
      expect(await close(own, id, 'GIVEN_UP', '3500.00')).toMatchObject({ taken: '2000.00', paidBack: '500.00', givenUp: '3500.00', left: '0.00' });
      expect(linesOf(await read(own, await runOf(own, JANUARY)), asha)).toEqual(['Basic pay 18000.00', 'PF 2160.00', 'ESI 135.00']);
      expect((await story(own)).filter(({ action }) => action.startsWith('PAY_OWED')).map(({ action, changes }) => [action, ...changes.map(({ field, from, to }) => `${field} ${from ?? to}`)]).reverse()).toEqual([
        ['PAY_OWED_CLOSED', 'what ADVANCE', 'amount 6000.00', 'day 2026-12-02', 'how MISTAKE'], ['PAY_OWED_TAKEN_BACK', 'what ADVANCE', 'amount 6000.00', 'day 2026-12-02', 'how MISTAKE'],
        ['PAY_OWED_PAID_BACK', 'what ADVANCE', 'amount 500.00', 'day 2027-01-05', 'how CASH'], ['PAY_OWED_CLOSED', 'what ADVANCE', 'amount 3500.00', 'day 2027-01-05', 'how GIVEN_UP'],
      ]);
    });

    it('what a run found waits for the yes to that run', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await type(own, asha, 'DEDUCTION', '8000', NOVEMBER, { componentId: own.damage });
      const november = await runOf(own, NOVEMBER);
      await review(own, november);
      const [rest] = await owedBy(own);
      expect(rest).toMatchObject({ kind: 'OTHER', part: 'Damage', month: NOVEMBER, left: '1295.00' });
      expect(await refusedWith(inCash(own, rest.id, '100'))).toMatchObject({ status: 409, code: 'RUN_NOT_APPROVED', message: 'The run for November 2026 is in review. Approve it first.' });
      expect(await outcome(close(own, rest.id, 'GIVEN_UP', '1295.00'))).toBe('409 RUN_NOT_APPROVED');
      await approve(own, november);
      expect(await outcome(close(own, rest.id, 'MISTAKE'))).toBe('409 ALREADY_USED');
      await inCash(own, rest.id, '295');
      at('2027-01-05');
      expect(linesOf(await read(own, await runOf(own, DECEMBER)), asha).at(-1)).toBe('Damage 1000.00');
      expect((await story(own)).find(({ action }) => action === 'PAY_OWED_PAID_BACK')?.changes.slice(0, 2)).toEqual([{ field: 'what', from: null, to: 'Damage' }, { field: 'month', from: null, to: NOVEMBER }]);
    });

    it('the start stays while an advance is open', async () => {
      const own = await payCompany();
      const { id } = await give(own, await paid(own, 'Asha'));
      const back = async () => as(own, async () => setup.takeBackStart(own.owner, false, (await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } })).version));
      expect(await refusedWith(back())).toMatchObject({ status: 409, code: 'ADVANCES_OPEN', message: expect.stringMatching(/^Asha has an open advance here/) });
      const [{ id: closing }] = (await close(own, id, 'GIVEN_UP', '6000.00')).moves;
      expect(await outcome(back())).toBe('done');
      // It would be open again, and the payroll of before does not know it.
      expect([await outcome(takeBack(own, id, closing!)), await outcome(inCash(own, id, '1'))]).toEqual(['409 NOT_STARTED', '409 NOT_STARTED']);
    });
  });

  describe('at the same moment', () => {
    it('two runs with the same arrears are sent: one pays them, and the other is out of date', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      at('2027-02-02');
      await raise(own, asha, 20_000, '2026-11-01');
      const runs = [await runOf(own, DECEMBER), await runOf(own, JANUARY)];
      for (const round of FIVE_TIMES) {
        const answers = await both(...runs.map((runId) => () => review(own, runId)));
        expect([round, [...answers].sort()]).toEqual([round, ['409 RUN_OUT_OF_DATE', 'done']]);
        expect([round, await prisma.payslipLine.count({ where: { month: monthStart(NOVEMBER), kind: 'ARREARS', payslip: { companyId: own.companyId, holdsMonth: { not: null } } } })]).toEqual([round, 1]);
        await sendBack(own, runs[answers.indexOf('done')]);
        for (const runId of runs) await calculate(own, runId);
      }
    });

    it('two advances for one person together are never more than two months of pay', async () => {
      const own = await payCompany();
      for (const round of FIVE_TIMES) {
        const asha = await paid(own, `Asha ${round}`);
        const twice = () => give(own, asha, { amount: '20000', monthlyCut: '5000' });
        expect([round, (await both(twice, twice)).sort()]).toEqual([round, ['400 amount', 'done']]);
      }
    });

    it('a run and money that comes back never take more than is left', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await finished(own, NOVEMBER);
      at('2027-01-05');
      const { id } = await give(own, asha, { amount: '3000', monthlyCut: '3000' });
      const december = await runOf(own, DECEMBER);
      for (const round of FIVE_TIMES) {
        const answers = await both(() => review(own, december), () => inCash(own, id, '2000'));
        expect([round, answers]).toEqual([round, expect.arrayContaining(['done'])]);
        const [{ left, moves }] = await owedBy(own);
        expect([round, ['0.00', '1000.00']]).toEqual([round, expect.arrayContaining([left])]);
        expect(answers.filter((answer) => answer !== 'done').every((answer) => ['409 RUN_OUT_OF_DATE', '409 NOTHING_LEFT', '400 amount'].includes(answer))).toBe(true);
        for (const move of moves) if (move.id && !move.takenBack) await takeBack(own, id, move.id);
        if ((await read(own, december)).status === 'REVIEW') await sendBack(own, december);
        await calculate(own, december);
      }
    });

    it('a run that goes back and money that comes back of what it found: one of them waits, and nothing is left without its debt', async () => {
      const own = await payCompany();
      const asha = await paid(own, 'Asha');
      await type(own, asha, 'DEDUCTION', '8000', NOVEMBER, { componentId: own.damage });
      const november = await finished(own, NOVEMBER);
      for (const round of FIVE_TIMES) {
        const [{ id }] = await owedBy(own, own.owner, 'open');
        const answers = await both(() => sendBack(own, november), () => inCash(own, id, '295'));
        expect([round, [['done', '404'], ['409 OWED_PAID_BACK', 'done']]]).toEqual([round, expect.arrayContaining([answers])]);
        if (answers[0] !== 'done') {
          const [{ moves }] = await owedBy(own, own.owner, 'open');
          await takeBack(own, id, moves.find(({ takenBack }) => !takenBack)!.id!);
          await sendBack(own, november);
        }
        await calculate(own, november);
        await finish(own, november);
      }
    });
  });

  describe('who sees and changes what', () => {
    it('the Owner and HR change it, others read it, and HR nothing about themselves', async () => {
      const [own, other] = [await payCompany(), await payCompany()];
      const [asha, meena] = [await paid(own, 'Asha'), await paid(own, 'Meena', 18_000, { userId: own.hr.id })];
      const { id } = await give(own, asha);
      expect(await outcome(give(own, meena))).toBe('403 OWN_RECORD');
      const { id: ofMeena } = await give(own, meena, { user: own.owner });
      expect((await owedBy(own, own.hr)).map(({ employee, mayChange }) => [employee.name, mayChange])).toEqual([['Asha', true], ['Meena', false]]);
      for (const user of [own.accountant, own.admin, { ...own.owner, apiKeyId: 'k' }]) expect((await owedBy(own, user)).map(({ mayChange }) => mayChange)).toEqual([false, false]);
      for (const step of [() => inCash(own, ofMeena, '1'), () => close(own, ofMeena, 'GIVEN_UP', '6000.00'), () => as(own, () => advances.change(own.hr, ofMeena, { monthlyCut: '2000', skipped: [], reason: 'x', version: 1 }))]) expect(await outcome(step())).toBe('403 OWN_RECORD');
      expect(await owedBy(other)).toEqual([]);
      expect(await outcome(inCash(other, id, '1'))).toBe('404');
      expect(await outcome(as(other, () => advances.limits(other.owner, asha, '2026-12-02')))).toBe('404');
      const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_OWED' }, select: { newValues: true } });
      expect(logged).toEqual([{ newValues: { event: 'PAY_ADVANCE_GIVEN' } }, { newValues: { event: 'PAY_ADVANCE_GIVEN' } }]);
    });

    it('of somebody whose pay is hidden nobody but the Owner reads anything, and once shown again only that something was taken', async () => {
      const own = await payCompany();
      const farid = await paid(own, 'Farid', 40_000, { esi: 'OUT' });
      const { id } = await give(own, farid, { amount: '7654', monthlyCut: '4321' });
      const logged = () => prisma.auditLog.count({ where: { companyId: own.companyId, entityType: 'PAYROLL_OWED' } });
      const before = await logged();
      await hide(own, farid);
      await give(own, farid, { amount: '1234', monthlyCut: '1234', user: own.owner });
      await finished(own, NOVEMBER, true);
      at('2027-01-05');
      const december = await finished(own, DECEMBER, true);
      expect(linesOf(await read(own, december), farid).slice(-2).sort()).toEqual(['Advance of 2 December 2026 1234.00', 'Advance of 2 December 2026 4321.00']);
      await inCash(own, id, '100', { user: own.owner });
      expect(await logged()).toBe(before);
      for (const user of [own.hr, own.accountant, own.admin]) {
        expect(await owedBy(own, user)).toEqual([]);
        expect(JSON.stringify(await story(own, user))).not.toMatch(/7654|4321|1234|PAY_ADVANCE|PAY_OWED/);
      }
      for (const step of [() => inCash(own, id, '1'), () => close(own, id, 'GIVEN_UP', '1.00'), () => takeBack(own, id, randomUUID())]) expect(await outcome(step())).toBe('404');
      expect(await outcome(give(own, farid))).toBe('403 PAY_HIDDEN');

      await hide(own, farid, false);
      const [toOwner, toHr] = [await owedBy(own), await owedBy(own, own.hr)].map((rows) => rows.find((row) => row.id === id)!.moves[0]);
      expect(toOwner).toMatchObject({ what: 'TAKEN', amount: '4321.00', month: DECEMBER, run: { id: december, month: DECEMBER, ownerOnly: true } });
      expect(toHr).toEqual({ ...toOwner, month: null, run: null, day: '2027-01-05' });
      // What was written while the pay was hidden stays with the Owner.
      expect((await story(own, own.hr)).filter(({ action }) => /PAY_ADVANCE|PAY_OWED/.test(action))).toHaveLength(1);
    });
  });

  it('200 people with twelve paid months are calculated in time, with as many queries as 3', async () => {
    const own = await payCompany('2026-10');
    at('2027-10-05');
    const { companyId } = own;
    const months = Array.from({ length: 12 }, (_, i) => monthsLater(monthStart('2026-10'), i));
    const runs = months.map((month) => ({ id: randomUUID(), month }));
    await prisma.payrollRun.createMany({ data: runs.map(({ id, month }) => ({ id, companyId, periodYear: month.getUTCFullYear(), periodMonth: month.getUTCMonth() + 1, method: 'FULL' as const, status: 'APPROVED' as const, reviewedAt: monthsLater(month, 1), approvedAt: monthsLater(month, 1) })) });
    const crowd = async (count: number) => {
      const staff = Array.from({ length: count }, () => ({ id: randomUUID(), companyId, employeeCode: `C-${++seq}`, name: `Worker ${seq}`, joiningDate: parseDay('2024-03-04') }));
      await prisma.employee.createMany({ data: staff });
      const day = parseDay('2026-01-01');
      await prisma.employeeSalaryStructureLine.createMany({ data: staff.map(({ id }) => ({ companyId, employeeId: id, componentId: own.basic, amount: 18_000, payType: 'MONTHLY' as const, typedOn: day, createdAt: day, effectiveFrom: day })) });
      const decided = staff.map(({ id }) => ({ companyId, employeeId: id, month: monthStart('2026-10'), enteredById: own.owner.id, enteredAt: day }));
      await prisma.hrPfCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'PF_AND_PENSION' as const, employeeOn: 'CEILING' as const, employerOn: 'CEILING' as const })) });
      await prisma.hrEsiCover.createMany({ data: decided.map((row) => ({ ...row, cover: 'IN' as const })) });
      await freeFromTax(prisma, companyId, ...staff.map(({ id }) => id));
      const slips = staff.flatMap(({ id: employeeId }) => runs.map((run) => ({ id: randomUUID(), runId: run.id, companyId, employeeId, forYear: run.month.getUTCFullYear(), forMonth: run.month.getUTCMonth() + 1, holdsMonth: run.month })));
      await prisma.payslip.createMany({ data: slips });
      await prisma.payslipLine.createMany({ data: slips.map(({ id: payslipId, holdsMonth }) => {
        const [from, to] = [holdsMonth, new Date(monthsLater(holdsMonth, 1).getTime() - 86_400_000)].map((one) => one.toISOString().slice(0, 10));
        const detail = { of: 'MONTH', amounts: [{ from, to, amount: '18000.00' }], monthDays: Number(to.slice(8)), employed: { from, to }, unpaidDays: '0', reduced: true };
        return { payslipId, componentId: own.basic, name: 'Basic pay', type: 'EARNING' as const, amount: 18_000, kind: 'BASIC' as const, source: 'PAY' as const, wageGroup: 'FULL' as const, countsForPt: true, taxable: true, detail };
      }) });
      const inPf = { pfCover: 'PF_AND_PENSION', pfEmployeeOn: 'CEILING', pfEmployerOn: 'CEILING', pfWages: 18_000, pensionWages: 18_000, insuranceWages: 18_000, pfEmployee: 2_160, pension: 1_499, pfEmployer: 661, insurance: 90 } as const;
      await prisma.payslipStatutory.createMany({ data: slips.map(({ id: payslipId, holdsMonth }) => ({ payslipId, companyId, month: holdsMonth, wages: 18_000, ...inPf, esiWages: 18_000, esiEmployee: 135, esiEmployer: 585, law: {} })) });
    };
    await crowd(3);
    const october = await runOf(own, '2027-10');
    const measure = async () => {
      const [counts, seconds]: number[][] = [[], []];
      for (const work of [() => calculate(own, october), () => read(own, october)]) {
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
    // These rows came all at once, so the database does not know of them yet and may plan for one payslip where there are 2,400.
    // Whether it had looked by itself was a matter of chance. A company's payslips build up over months, and by then it has.
    await prisma.$executeRawUnsafe('ANALYZE');
    await measure();
    const many = await measure();
    process.stdout.write(`200 people, seconds to calculate and to open: ${many.seconds.map((one) => one.toFixed(2)).join(' and ')}\n`);
    expect(many.counts).toEqual(few.counts);
    // About 0.75 s and 0.5 s in CI, and 2 s and 1.3 s on a developer's computer.
    expect(many.seconds[0]).toBeLessThan(5);
    expect(many.seconds[1]).toBeLessThan(2);
    expect(await read(own, october)).toMatchObject({ employeeCount: 200, netTotal: '3141000.00', outOfDate: false });
  });
});

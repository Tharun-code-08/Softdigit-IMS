import { createHash, randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import * as XLSX from 'xlsx';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { enterAccount } from '../src/modules/employees/account-store';
import { saveSealed, sealedNumber } from '../src/modules/employees/employee-secrets';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { OwnerHomeService } from '../src/modules/hr-home/owner-home.service';
import { HiddenPayService } from '../src/modules/payroll/hidden-pay.service';
import type { fullRun } from '../src/modules/payroll/month/full-run';
import { PayInputsService } from '../src/modules/payroll/month/pay-inputs.service';
import { formatDay, parseDay } from '../src/modules/payroll/pay-lines';
import type { MakePaymentFileDto, RecordPaymentsDto, RunPaymentDto } from '../src/modules/payroll/payments/run-payments.dto';
import { RunPaymentsService } from '../src/modules/payroll/payments/run-payments.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PayslipsService } from '../src/modules/payroll/payslips/payslips.service';
import { PaySetupService } from '../src/modules/payroll/setup/pay-setup.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { countQueries } from './helpers/count-queries';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, sendForReview, setCovers, startedFrom } from './helpers/pay-ready';

/** Who was paid from a run of the new payroll, and its bank files, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('The payments of a run of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let payroll: PayrollService;
  let payments: RunPaymentsService;
  let payslips: PayslipsService;
  /** The PDFs are not made here. */
  const payslipFiles = { begin: jest.fn(async () => undefined) };
  let inputs: PayInputsService;
  let hiddenPay: HiddenPayService;
  let history: HrHistoryService;
  let home: OwnerHomeService;
  let setup: PaySetupService;
  let queries: ReturnType<typeof countQueries>;
  const companies: string[] = [];
  let seq = 0;
  const savedKeys = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY };
  jest.setTimeout(180_000);

  const JANUARY = '2027-01';
  type FullRun = Awaited<ReturnType<typeof fullRun>>;
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; basic: string };

  /** Noon in India on a day. Only the clock: the database driver needs its timers. */
  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  /** Runs a call as over HTTP: inside the company, never above it. The clock goes on a little, for the order of what is stored. */
  const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
  };

  beforeAll(async () => {
    process.env.SECRET_VAULT_KEYS = `pp-${tag}:${Buffer.alloc(32, tag).toString('base64')}`;
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
    queries = countQueries();
    prisma = new PrismaService();
    await prisma.$connect();
    const audit = new AuditService(prisma);
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    const office = new HrOffice(flags);
    payroll = new PayrollService(prisma, audit, office, new PayrollBooks(payrollPortStub()));
    payments = new RunPaymentsService(prisma, audit, payroll, payslipFiles as never, new PayrollBooks(payrollPortStub()));
    payslips = new PayslipsService(prisma, audit, {} as never, payslipFiles as never, {} as never);
    inputs = new PayInputsService(prisma, audit, office);
    hiddenPay = new HiddenPayService(prisma, payroll, office, audit);
    history = new HrHistoryService(prisma, office);
    home = new OwnerHomeService(prisma, payroll);
    setup = new PaySetupService(prisma, audit, payroll, new PayrollBooks(payrollPortStub()));
  });
  beforeEach(() => {
    payslipFiles.begin.mockClear();
    at('2027-02-02');
  });
  afterEach(() => { jest.useRealTimers(); });
  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', savedKeys.keys], ['SECRET_VAULT_ACTIVE_KEY', savedKeys.active]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (!prisma) return;
    const ofTests = { where: { companyId: { in: companies } } };
    // Payments hold their file, and a file and a payslip hold the run and the employees.
    await prisma.hrPayment.deleteMany(ofTests);
    await prisma.hrPaymentFile.deleteMany(ofTests);
    await prisma.payrollRun.deleteMany(ofTests);
    await prisma.companyMembership.deleteMany(ofTests);
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  const RIGHTS = ['employee:read', 'employee:write', 'employee:private', 'payroll:read', 'payroll:manage'];
  async function login(companyId: string, name: string, role: RoleName, marks: Partial<RequestUser> = {}): Promise<RequestUser> {
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: role } });
    const { id, email } = await prisma.user.create({ data: { name, email: `pp-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
  }
  /** Registered for PF and ESI since October 2026. The new payroll makes the runs from January 2027 on. */
  async function payCompany(): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PY${tag}${++seq}`, companyName: `Payments ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    const accountant = await login(companyId, 'Kavin', RoleName.ACCOUNTANT, { permissions: ['employee:read', 'payroll:read'] });
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `PY-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `py-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place: 'TOWN' });
    await startedFrom(prisma, companyId, JANUARY);
    return { companyId, shopId, owner, hr, accountant, basic: basic.id };
  }

  const IFSC = 'HDFC0000123';
  /** Sealed for this person, as it is stored. */
  const sealOf = (who: { companyId: string; employeeId: string }, number: string) => {
    const { hint, kekId, wrappedKey, ciphertext } = sealedNumber(who, 'BANK_ACCOUNT', number);
    return { hint, kekId, wrappedKey, ciphertext };
  };
  type Hired = { account?: string | null; upiId?: string; esi?: 'IN' | 'OUT'; more?: Partial<Prisma.EmployeeUncheckedCreateInput> };
  /** Somebody who has worked here for years, is in PF with pension and free from professional tax. The record and the lines of accounts say the same. */
  async function paid(of: Own, name: string, amount: number, { account = '001234567890', upiId, esi = 'IN', more }: Hired = {}): Promise<string> {
    const { companyId, shopId, owner, basic } = of;
    const day = parseDay('2026-01-01');
    const { id: employeeId } = await prisma.employee.create({
      data: { companyId, shopId, employeeCode: `E-${String(++seq).padStart(5, '0')}`, name, joiningDate: parseDay('2024-03-04'), upiId, ...(account && { bankAccountName: name, bankIfsc: IFSC }), ...more },
    });
    const who = { companyId, employeeId };
    await prisma.employeeSalaryStructureLine.create({ data: { ...who, componentId: basic, amount, payType: 'MONTHLY', typedOn: day, createdAt: day, effectiveFrom: day } });
    await setCovers(prisma, { ...who, userId: owner.id }, JANUARY, { pf: 'PF_AND_PENSION', esi });
    await freeFromTax(prisma, companyId, employeeId);
    if (account) {
      const sealed = sealOf(who, account);
      await saveSealed(prisma, who, 'BANK_ACCOUNT', sealed);
      await prisma.hrBankAccount.create({ data: { ...who, way: 'BANK', holder: name, ifsc: IFSC, ...sealed, applied: true, enteredAt: day } });
    }
    if (upiId) await prisma.hrBankAccount.create({ data: { ...who, way: 'UPI', upiId, applied: true, enteredAt: day } });
    return employeeId;
  }
  /** Another account from today on. */
  const newAccount = ({ companyId, owner }: Own, employeeId: string, number: string) => {
    const [who, today] = [{ companyId, employeeId }, parseDay(formatDay(new Date()))];
    return prisma.$transaction((tx) => enterAccount(tx, who, { way: 'BANK', from: today, facts: { holder: 'New Name', ifsc: IFSC, upiId: null, sealed: sealOf(who, number) } }, today, { id: owner.id, now: new Date() }));
  };

  const read = async (of: Own, runId: string, user = of.owner) => (await as(of, () => payroll.getRun(user, runId))) as FullRun;
  const approve = async (of: Own, runId: string) => {
    await as(of, () => sendForReview(payroll, of.owner, runId));
    const { netTotal, reviewedAt } = await read(of, runId);
    return as(of, () => payroll.approve(of.owner, runId, { expectedNetTotal: netTotal!, reviewedAt: reviewedAt!.toISOString() }));
  };
  const draft = async (of: Own, ownerOnly?: true) => {
    const { id } = await as(of, () => payroll.createRun(of.owner, { periodYear: 2027, periodMonth: 1, ownerOnly }));
    await as(of, () => payroll.generate(of.owner, id));
    return id;
  };
  const approved = async (of: Own, ownerOnly?: true) => {
    const id = await draft(of, ownerOnly);
    await approve(of, id);
    return id;
  };
  const sendBack = (of: Own, runId: string, notPaidBy?: string[], user = of.owner) => as(of, () => payroll.returnToDraft(user, runId, { reason: 'Once more', status: 'APPROVED', notPaidBy }));
  const hide = (of: Own, employeeId: string, hidden = true) => as(of, () => hiddenPay.set(of.owner, employeeId, { hidden }));
  /**
   * Asha, whose 18,000 are 15,705.00 without PF 2,160 and ESI 135; Bala, whose 20,000 are 17,450.00 without 2,400 and 150; and Chitra,
   * whose 10,000 are 8,725.00 without 1,200 and 75. Together 41,880.00, approved on 2 February. It is the 4th now.
   */
  async function three(chitra: Hired = {}) {
    const own = await payCompany();
    const [a, b, c] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 20_000, { account: '500033334444', upiId: 'bala@bank' }), await paid(own, 'Chitra', 10_000, { account: '500055556666', ...chitra })];
    const runId = await approved(own);
    at('2027-02-04');
    return { own, runId, asha: a, bala: b, chitra: c };
  }

  const list = (of: Own, runId: string, user = of.owner) => as(of, () => payments.of(user, runId));
  const open = async (of: Own, runId: string, ...names: string[]) => (await list(of, runId)).payments.filter(({ state, employee }) => state === 'OPEN' && names.includes(employee.name));
  const one = async (of: Own, runId: string, name: string, state: RunPaymentDto['state'] = 'OPEN') => (await list(of, runId)).payments.find((payment) => payment.state === state && payment.employee.name === name)!;
  const sumOf = (lines: { amount: string }[]) => (lines.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0) / 100).toFixed(2);
  type Recorded = Partial<RecordPaymentsDto> & { user?: RequestUser };
  const recordOf = (lines: RunPaymentDto[], more: Partial<RecordPaymentsDto> = {}): RecordPaymentsDto =>
    ({ ids: lines.map(({ id }) => id), how: 'CASH', date: '2027-02-04', reference: null, fileId: null, notPaidBy: [], expectedTotal: sumOf(lines), ...more });
  const record = async (of: Own, runId: string, names: string[], { user = of.hr, ...more }: Recorded = {}) => {
    const lines = await open(of, runId, ...names);
    return as(of, () => payments.record(user, runId, recordOf(lines, more)));
  };
  type Filed = Partial<MakePaymentFileDto> & { user?: RequestUser };
  const fileOf = (lines: RunPaymentDto[], more: Partial<MakePaymentFileDto> = {}): MakePaymentFileDto =>
    ({ format: 'xlsx', no: 1, payments: lines.map(({ id, accountNow }) => ({ id, bankAccountId: accountNow?.id ?? randomUUID() })), notPaidBy: [], expectedTotal: sumOf(lines), ...more });
  const makeFile = async (of: Own, runId: string, names: string[], { user = of.hr, ...more }: Filed = {}) => {
    const lines = await open(of, runId, ...names);
    return as(of, () => payments.makeFile(user, runId, fileOf(lines, more)));
  };
  const hold = (of: Own, id: string, reason = 'Keys not returned', notPaidBy: string[] = [], user = of.hr) => as(of, () => payments.hold(user, id, { reason, notPaidBy }));
  const release = (of: Own, id: string, user = of.hr) => as(of, () => payments.release(user, id, { reason: 'Keys are back' }));
  const undo = (of: Own, id: string, kind: 'CAME_BACK' | 'MISTAKE', { user = of.hr, date = '2027-02-04' }: { user?: RequestUser; date?: string } = {}) =>
    as(of, () => payments.undo(user, id, { as: kind, date, reason: 'The bank said so' }));
  /** Of the run: whose payslip was given out, in which version, and whether it was taken back. */
  const givenOut = async (runId: string) =>
    (await prisma.payslipVersion.findMany({ where: { runId }, orderBy: [{ employee: { name: 'asc' } }, { version: 'asc' }], select: { version: true, takenBackAt: true, employee: { select: { name: true } } } }))
      .map(({ employee, version, takenBackAt }) => [employee.name, version, takenBackAt ? 'taken back' : 'out']);
  /** What the list of payments says of payslips: who gets one with the payment, and who is left. */
  const saidOfPayslips = async (of: Own, runId: string, user = of.owner) => {
    const { payments: lines, payslipsLeft } = await list(of, runId, user);
    return { gives: lines.filter(({ givesPayslip }) => givesPayslip).map(({ employee }) => employee.name), left: payslipsLeft.map(({ name }) => name) };
  };
  const story = async (of: Own, user: RequestUser, query: object = {}) => (await as(of, () => history.list(user, { take: 100, ...query }))).data;
  const typeHold = (of: Own, employeeId: string, user = of.hr) => as(of, () => inputs.add(user, { employeeId, month: JANUARY, kind: 'HOLD', key: randomUUID(), reason: 'Advance is open' }));
  const liveHolds = (employeeId: string) => prisma.hrPayInput.findMany({ where: { employeeId, kind: 'HOLD', takenOutAt: null }, select: { month: true, reason: true, enteredById: true } });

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

  it('tells the books of each step in the same transaction', async () => {
    const own = await payCompany();
    const { companyId, owner, hr } = own;
    const asha = await paid(own, 'Asha', 18_000);
    const account = async (code: string, name: string, accountType: 'BANK' | 'CASH') => ({ id: (await prisma.glAccount.create({ data: { companyId, code, name, rootType: 'ASSET', accountType } })).id, name: `${code} ${name}`, kind: accountType });
    const [bank, cash] = [await account('1121', 'Bank', 'BANK'), await account('1131', 'Cash', 'CASH')];
    const port = payrollPortStub();
    port.books.mockResolvedValue({ startsOn: parseDay('2027-01-10') });
    port.moneyAccounts.mockResolvedValue({ accounts: [bank, cash], suggested: {} });
    port.onRunApproved.mockResolvedValue(true);
    const [books, audit, office] = [new PayrollBooks(port), new AuditService(prisma), new HrOffice(flags)];
    const runs = new PayrollService(prisma, audit, office, books);
    const pays = new RunPaymentsService(prisma, audit, runs, payslipFiles as never, books);
    const stored = () => prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } });
    const runId = await draft(own);

    port.problems.mockResolvedValue([{ code: 'PERIOD_CLOSED', day: parseDay('2027-01-31'), period: 'January 2027', state: 'LOCKED' }]);
    expect((await as(own, () => runs.checkRun(owner, runId))).mustFix).toMatchObject([{ code: 'PERIOD_CLOSED', employeeId: null, name: null, link: null }]);
    port.problems.mockResolvedValue([]);
    const yes = async (knowsBooks?: boolean) => {
      const { netTotal, reviewedAt } = await stored();
      return as(own, () => runs.approve(owner, runId, { expectedNetTotal: netTotal.toFixed(2), reviewedAt: reviewedAt!.toISOString(), knowsBooks }));
    };
    await as(own, () => sendForReview(runs, owner, runId));
    expect((await prisma.payslip.findFirstOrThrow({ where: { runId } })).shopDays).toEqual([{ shopId: own.shopId, days: 31 }]);
    // The entry would be the pay of one person.
    expect((await as(own, () => runs.getRun(owner, runId)) as FullRun).books).toMatchObject({ state: 'WILL_BOOK', mustKnow: expect.any(String) });
    expect(await outcome(yes())).toBe('409 BOOKS_SHOW_PAY');
    expect(await stored()).toMatchObject({ status: 'REVIEW', bookedOn: null });
    expect(await prisma.hrPayment.count({ where: { runId } })).toBe(0);
    await yes(true);
    expect(await stored()).toMatchObject({ status: 'APPROVED', bookedOn: parseDay('2027-01-31'), entryNo: 0 });
    expect(port.onRunApproved.mock.calls[0][1]).toMatchObject({ runId, entryNo: 0, month: 'January 2027' });

    expect(await as(own, () => hiddenPay.inBooks(owner, asha))).toEqual({ inBooks: true });
    await as(own, () => runs.returnToDraft(owner, runId, { reason: 'Once more', status: 'APPROVED' }));
    // The entry and the one that turned it round both stay.
    expect(await as(own, () => hiddenPay.inBooks(owner, asha))).toEqual({ inBooks: true });
    expect(port.onRunSentBack).toHaveBeenCalledTimes(1);
    expect(await stored()).toMatchObject({ status: 'DRAFT', bookedOn: null, bookedPfAdmin: null, entryNo: 1 });
    await as(own, () => sendForReview(runs, owner, runId));
    await yes(true);

    at('2027-02-04');
    const lines = await open(own, runId, 'Asha');
    const pay = (booksAccountId?: string) => as(own, () => pays.record(hr, runId, { ...recordOf(lines), booksAccountId }));
    expect([await outcome(pay()), await outcome(pay(bank.id))]).toEqual(['400 booksAccountId', '400 booksAccountId']);
    expect(await stored()).toMatchObject({ status: 'APPROVED' });
    await pay(cash.id);
    expect(port.onMoneyMoved.mock.calls[0][1]).toMatchObject([{ id: lines[0].id, out: true, accountId: cash.id, day: parseDay('2027-02-04') }]);
    expect(await one(own, runId, 'Asha', 'PAID')).toMatchObject({ inBooks: true });
    expect((await story(own, owner)).find(({ action }) => action === 'PAYMENT_PAID')!.changes).toContainEqual({ field: 'account', from: null, to: '1131 Cash' });
    await as(own, () => pays.undo(hr, lines[0].id, { as: 'CAME_BACK', date: '2027-02-04', reason: 'The bank said so' }));
    expect(port.onMoneyUndone.mock.calls[0][1]).toMatchObject({ id: lines[0].id, day: parseDay('2027-02-04') });

    // Before the pay is hidden the Owner is told that it stands there.
    expect(await as(own, () => hiddenPay.inBooks(owner, asha))).toEqual({ inBooks: true });
    expect(await outcome(as(own, () => hiddenPay.inBooks(hr, asha)))).toBe('403 OWNER_ONLY');
    expect(await as(own, async () => hiddenPay.inBooks(owner, await paid(own, 'Dinesh', 10_000, { more: { joiningDate: parseDay('2027-02-01') } })))).toEqual({ inBooks: false });
  });

  it('makes one payment for each person, and the run is paid once nobody is left', async () => {
    const { own, runId } = await three();
    const before = await list(own, runId, own.hr);
    expect(before).toMatchObject({ made: true, withOwner: false, payDue: '2027-02-05', paid: 'NONE', total: '41880.00', mayRecord: true, mayMakeFile: true, seesAccounts: true, files: [] });
    expect(before.payments.map(({ employee, amount, state, accountNow, problem, other }) => [employee.name, amount, state, accountNow?.ending, problem, other])).toEqual([
      ['Asha', '15705.00', 'OPEN', '7890', null, null], ['Bala', '17450.00', 'OPEN', '4444', null, null], ['Chitra', '8725.00', 'OPEN', '6666', null, null],
    ]);
    expect(await read(own, runId)).toMatchObject({ status: 'APPROVED', paid: 'NONE', actions: ['return', 'release'] });

    // A file pays nobody.
    const { name, content } = await makeFile(own, runId, ['Asha', 'Bala']);
    expect(name).toBe('salaries-2027-01-file-1.xlsx');
    const rows = XLSX.utils.sheet_to_json<(string | number)[]>(Object.values(XLSX.read(content).Sheets)[0], { header: 1 });
    expect(rows).toHaveLength(3);
    expect(rows[1].slice(0, 6)).toEqual([1, 'Asha', '001234567890', IFSC, 15705, 'NEFT']);
    const [asha] = before.payments;
    expect(rows[1][6]).toBe(`SAL2701${asha.id.replaceAll('-', '').slice(0, 10).toUpperCase()}`);
    const stored = await prisma.hrPaymentFile.findFirstOrThrow({ where: { runId } });
    expect(stored).toMatchObject({ no: 1, ownerOnly: false, layout: 'GENERAL 1', format: 'xlsx', sha256: createHash('sha256').update(content).digest('hex'), madeById: own.hr.id });
    expect([stored.total.toFixed(2), [...stored.employeeIds].sort()]).toEqual(['33155.00', before.payments.slice(0, 2).map(({ employee }) => employee.id).sort()]);
    const filed = await list(own, runId);
    expect(filed).toMatchObject({ paid: 'NONE', files: [{ id: stored.id, no: 1, own: false, people: 2, total: '33155.00', gone: 0, by: 'Meena' }] });
    expect(filed.payments.map(({ fileId, inFiles }) => [fileId, inFiles])).toEqual([[stored.id, [stored.id]], [stored.id, [stored.id]], [null, []]]);

    await record(own, runId, ['Asha', 'Bala'], { how: 'BANK', reference: 'N1', fileId: stored.id, date: '2027-02-03' });
    expect(await read(own, runId)).toMatchObject({ status: 'APPROVED', paid: 'PART', actions: ['release'] });
    expect(await outcome(as(own, () => payroll.exportRun(own.hr, runId)))).toBe('409 RUN_STATUS_CHANGED');
    await record(own, runId, ['Chitra'], { how: 'CHEQUE', reference: 'C77' });
    const done = await read(own, runId);
    expect(done).toMatchObject({ status: 'PAID', paid: 'ALL', actions: [], paymentReference: null });
    expect(formatDay(done.paymentDate!)).toBe('2027-02-04');
    expect((await as(own, () => payroll.listRuns(own.accountant)))[0]).toMatchObject({ status: 'PAID', paid: 'ALL' });
    expect((await as(own, () => payroll.exportRun(own.hr, runId))).content.toString('utf8').trim().split('\r\n')).toHaveLength(4);

    const told = (await story(own, own.hr)).filter(({ action }) => action.startsWith('PAYMENT_') || action === 'RUN_PAID');
    expect(told.map(({ action }) => action).sort()).toEqual(['PAYMENT_FILE_MADE', 'PAYMENT_PAID', 'PAYMENT_PAID', 'PAYMENT_PAID', 'RUN_PAID']);
    expect(told.find(({ action, employee }) => action === 'PAYMENT_PAID' && employee?.name === 'Asha')!.changes.map(({ field, to }) => [field, to])).toEqual([
      ['amount', '15705.00'], ['how', 'BANK'], ['paidOn', '2027-02-03'], ['reference', 'N1'], ['file', '1'],
    ]);
  });

  it('refuses what cannot be right, and then nothing is saved', async () => {
    const { own, runId, chitra } = await three({ account: null });
    const all = ['Asha', 'Bala', 'Chitra'];
    expect(await outcome(record(own, runId, all, { date: '2027-02-05' }))).toBe('400 date');
    expect(await outcome(record(own, runId, all, { how: 'UPI', reference: '' }))).toBe('400 reference');
    expect(await outcome(record(own, runId, all, { fileId: randomUUID() }))).toBe('400 fileId');
    expect(await outcome(record(own, runId, all, { expectedTotal: '41880.01' }))).toBe('409 RUN_TOTAL_CHANGED');
    expect(await outcome(record(own, runId, all, { notPaidBy: [randomUUID()] }))).toBe('409 PAYMENTS_CHANGED');
    expect(await outcome(as(own, () => payments.record(own.hr, runId, { ...recordOf([]), ids: [randomUUID()] })))).toBe('409 PAYMENTS_CHANGED');
    expect(await refusedWith(record(own, runId, all, { how: 'BANK', reference: 'N1' }))).toMatchObject({
      status: 409, code: 'PAY_ACCOUNT_MISSING', message: 'Chitra has no complete bank account here. Enter it first, or choose how it was really paid.', details: { people: ['Chitra'] },
    });
    // Who has no account is only for whoever may see the accounts.
    const blind = { ...own.accountant, permissions: ['payroll:read', 'payroll:manage'] };
    expect(await refusedWith(record(own, runId, all, { how: 'UPI', reference: 'U1', user: blind }))).toMatchObject({
      code: 'PAY_ACCOUNT_MISSING', message: 'Somebody you chose has no UPI ID here. Ask the Owner or HR.', details: undefined,
    });
    await prisma.employee.update({ where: { id: chitra }, data: { bankAccountName: 'Chi, tra', bankIfsc: IFSC } });
    // The record becomes a line of its own first, so the page has to be read again.
    expect(await outcome(makeFile(own, runId, all))).toBe('409 ACCOUNT_CHANGED');
    expect(await refusedWith(makeFile(own, runId, all))).toMatchObject({
      status: 409, code: 'FILE_NOT_READY', message: '1 person cannot stand in the file.', details: { people: [{ employeeId: chitra, name: 'Chitra', text: 'The account number of Chitra is missing.' }] },
    });
    expect([await prisma.hrPaymentFile.count({ where: { runId } }), await prisma.hrPayment.count({ where: { runId, state: 'OPEN', fileId: null } })]).toEqual([0, 3]);
    expect((await story(own, own.owner)).filter(({ action }) => action.startsWith('PAYMENT_'))).toEqual([]);
    expect((await list(own, runId)).payments[2]).toMatchObject({ problem: 'The account number of Chitra is missing.', accountNow: { holder: 'Chi, tra', ending: null } });
  });

  describe('nobody is paid twice', () => {
    it('because nobody leaves a file without a word about exactly that file', async () => {
      const { own, runId } = await three();
      await makeFile(own, runId, ['Asha', 'Bala']);
      const { files: [{ id: first }] } = await list(own, runId);
      const asha = await one(own, runId, 'Asha');
      expect(await refusedWith(record(own, runId, ['Asha']))).toEqual({
        status: 409, code: 'IN_A_FILE', message: 'Asha stands in file 1. If the bank did not pay them from it, and will not, say so first.', details: { files: [{ id: first, no: 1 }], people: ['Asha'] },
      });
      expect(await outcome(record(own, runId, ['Asha'], { notPaidBy: [first, randomUUID()] }))).toBe('409 IN_A_FILE');
      expect(await outcome(hold(own, asha.id))).toBe('409 IN_A_FILE');
      expect(await outcome(makeFile(own, runId, ['Asha', 'Chitra'], { no: 2 }))).toBe('409 IN_A_FILE');
      expect(await outcome(sendBack(own, runId))).toBe('409 IN_A_FILE');
      // The same press again, or an old page.
      expect(await outcome(makeFile(own, runId, ['Chitra']))).toBe('409 FILES_CHANGED');

      await record(own, runId, ['Asha'], { notPaidBy: [first] });
      const { payments: [paidByHand], files } = await list(own, runId);
      expect(paidByHand).toMatchObject({ state: 'PAID', how: 'CASH', fileId: null, inFiles: [first], account: null });
      expect(files).toMatchObject([{ people: 2, gone: 1 }]);
      expect((await story(own, own.hr)).find(({ action }) => action === 'PAYMENT_PAID')!.changes).toContainEqual({ field: 'notPaidBy', from: null, to: '1' });
      expect(await outcome(as(own, () => payments.record(own.hr, runId, recordOf([asha], { notPaidBy: [first] }))))).toBe('409 PAYMENTS_CHANGED');
      expect(await outcome(record(own, runId, ['Chitra'], { how: 'BANK', reference: 'N1', fileId: first }))).toBe('409 PAYMENTS_CHANGED');
    });

    it('because after a mistake somebody still stands in the file, and after the money came back gets a payment of its own', async () => {
      const { own, runId } = await three();
      await makeFile(own, runId, ['Asha', 'Bala', 'Chitra']);
      const { files: [{ id: first }] } = await list(own, runId);
      await record(own, runId, ['Asha', 'Bala', 'Chitra'], { how: 'BANK', reference: 'N1', fileId: first });
      expect(await read(own, runId)).toMatchObject({ status: 'PAID', paymentReference: 'N1' });

      const paidAsha = await one(own, runId, 'Asha', 'PAID');
      expect(await refusedWith(undo(own, paidAsha.id, 'MISTAKE', { date: '2027-02-03' }))).toMatchObject({ status: 400, message: 'Choose a day from 4 February 2027 to today.', details: { field: 'date' } });
      expect(await outcome(undo(own, paidAsha.id, 'MISTAKE', { date: '2027-02-05' }))).toBe('400 date');
      await undo(own, paidAsha.id, 'MISTAKE');
      const opened = await read(own, runId);
      expect(opened).toMatchObject({ status: 'APPROVED', paid: 'PART', paymentReference: null, paymentDate: null, paidAt: null, paidById: null, actions: [] });
      const again = await one(own, runId, 'Asha');
      expect(again).toMatchObject({ fileId: first, account: { id: paidAsha.account!.id }, amount: '15705.00', state: 'OPEN' });
      expect(await outcome(record(own, runId, ['Asha']))).toBe('409 IN_A_FILE');
      expect((await list(own, runId)).files[0].gone).toBe(0);

      const paidBala = await one(own, runId, 'Bala', 'PAID');
      await undo(own, paidBala.id, 'CAME_BACK');
      const bala = await one(own, runId, 'Bala');
      expect(bala).toMatchObject({ fileId: null, inFiles: [first], other: 'The last payment to this account came back.' });
      expect(bala.id).not.toBe(paidBala.id);
      await makeFile(own, runId, ['Bala'], { no: 2 });
      expect(await one(own, runId, 'Bala', 'CAME_BACK')).toMatchObject({ mayChange: false, undoneOn: '2027-02-04', reason: 'The bank said so', reference: 'N1' });
      expect(await outcome(undo(own, paidBala.id, 'CAME_BACK'))).toBe('409 PAYMENTS_CHANGED');
    });

    it('also when two people do it in the same moment', async () => {
      const { own, runId } = await three();
      const both = async (...works: (() => Promise<unknown>)[]) => (await Promise.all(works.map((work) => outcome(work())))).sort();
      /** Everybody is open and in no file again. */
      const reset = async () => {
        for (const { id, state } of (await list(own, runId)).payments) if (state === 'PAID') await undo(own, id, 'MISTAKE');
        for (const { id, state, fileId } of (await list(own, runId)).payments) {
          if (state === 'OPEN' && fileId) await hold(own, id, 'Reset', [fileId]);
          if (state === 'HELD' || (state === 'OPEN' && fileId)) await release(own, id);
        }
      };
      const nextNo = async () => Math.max(0, ...(await list(own, runId)).files.map(({ no }) => no)) + 1;
      for (let round = 1; round <= 3; round += 1) {
        const [asha] = await open(own, runId, 'Asha');
        expect([round, await both(() => as(own, () => payments.record(own.hr, runId, recordOf([asha]))), () => as(own, () => payments.record(own.owner, runId, recordOf([asha]))))]).toEqual([round, ['409 PAYMENTS_CHANGED', 'done']]);
        await reset();

        const [free] = await open(own, runId, 'Asha');
        const no = await nextNo();
        const cashOrFile = await both(() => as(own, () => payments.record(own.hr, runId, recordOf([free]))), () => as(own, () => payments.makeFile(own.owner, runId, fileOf([free], { no }))));
        expect([round, cashOrFile.includes('done'), ['409 IN_A_FILE', '409 PAYMENTS_CHANGED'].includes(cashOrFile[0])]).toEqual([round, true, true]);
        await reset();

        const pair = await open(own, runId, 'Asha', 'Bala');
        const next = await nextNo();
        expect([round, await both(...pair.map((line) => () => as(own, () => payments.makeFile(own.hr, runId, fileOf([line], { no: next })))))]).toEqual([round, ['409 FILES_CHANGED', 'done']]);
        await reset();

        const [held] = await open(own, runId, 'Asha');
        expect([round, await both(() => hold(own, held.id), () => as(own, () => payments.record(own.owner, runId, recordOf([held]))))]).toEqual([round, ['409 PAYMENTS_CHANGED', 'done']]);
        await reset();

        // Sent back, or paid: never both.
        const [line] = await open(own, runId, 'Asha');
        const paidOrBack = await both(() => as(own, () => payments.record(own.hr, runId, recordOf([line]))), () => sendBack(own, runId));
        expect([round, paidOrBack.length, paidOrBack[1], ['409 PAYMENTS_STARTED', '409 RUN_STATUS_CHANGED'].includes(paidOrBack[0])]).toEqual([round, 2, 'done', true]);
        if ((await read(own, runId)).status === 'DRAFT') await approve(own, runId);
        await reset();

        // The last two: whoever comes second closes the run.
        await record(own, runId, ['Chitra']);
        const [first, last] = await open(own, runId, 'Asha', 'Bala');
        expect([round, await both(() => as(own, () => payments.record(own.hr, runId, recordOf([first]))), () => as(own, () => payments.record(own.owner, runId, recordOf([last]))))]).toEqual([round, ['done', 'done']]);
        expect(await read(own, runId)).toMatchObject({ status: 'PAID', paid: 'ALL' });
        await reset();
        expect(await prisma.hrPayment.count({ where: { runId, state: { in: ['OPEN', 'HELD', 'PAID'] } } })).toBe(3);
      }
    });
  });

  describe('gives out the payslips of the people who are paid', () => {
    it('with the payment, but for those that are given out already', async () => {
      const { own, runId, chitra } = await three();
      expect(await as(own, () => payslips.release(own.hr, runId, [chitra]))).toEqual({ released: 1 });
      payslipFiles.begin.mockClear();
      expect(await saidOfPayslips(own, runId, own.hr)).toEqual({ gives: ['Asha', 'Bala'], left: [] });
      expect(await record(own, runId, ['Asha', 'Bala'])).toEqual({ ok: true, released: 2 });
      expect(payslipFiles.begin).toHaveBeenCalledTimes(1);
      expect(await saidOfPayslips(own, runId, own.hr)).toEqual({ gives: [], left: [] });
      expect(await record(own, runId, ['Chitra'])).toEqual({ ok: true, released: 0 });
      expect(payslipFiles.begin).toHaveBeenCalledTimes(1);
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'out'], ['Bala', 1, 'out'], ['Chitra', 1, 'out']]);
      const told = (await story(own, own.hr, { kind: 'pay' })).filter(({ action }) => action === 'PAYSLIP_RELEASED');
      expect(told.map(({ employee }) => employee?.name).sort()).toEqual(['Asha', 'Bala', 'Chitra']);
      for (const { by, changes } of told) expect([by, changes.map(({ field, to }) => [field, to])]).toEqual(['Meena', [['payslipMonth', JANUARY], ['version', '1']]]);
    });

    it('and none when the payment is refused', async () => {
      const { own, runId } = await three();
      expect(await outcome(record(own, runId, ['Asha'], { expectedTotal: '1.00' }))).toBe('409 RUN_TOTAL_CHANGED');
      expect(await outcome(record(own, runId, ['Asha', 'Bala', 'Chitra'], { how: 'UPI', reference: 'U1' }))).toBe('409 PAY_ACCOUNT_MISSING');
      expect(await givenOut(runId)).toEqual([]);
      expect(payslipFiles.begin).not.toHaveBeenCalled();
    });

    it('once, also when they are paid and released in the same moment', async () => {
      const { own, runId } = await three();
      const [asha, bala] = await open(own, runId, 'Asha', 'Bala');
      const twice = await Promise.all([own.hr, own.owner].map((user) => outcome(as(own, () => payments.record(user, runId, recordOf([asha]))))));
      expect(twice.sort()).toEqual(['409 PAYMENTS_CHANGED', 'done']);
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'out']]);
      const [paidBala, byButton] = await Promise.all([as(own, () => payments.record(own.hr, runId, recordOf([bala]))), as(own, () => payslips.release(own.owner, runId))]);
      expect(paidBala.released + byButton.released).toBe(2);
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'out'], ['Bala', 1, 'out'], ['Chitra', 1, 'out']]);
    });

    it('and they stay given out when the payment is undone, until the run is sent back', async () => {
      const { own, runId } = await three();
      await record(own, runId, ['Asha']);
      await undo(own, (await one(own, runId, 'Asha', 'PAID')).id, 'MISTAKE');
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'out']]);
      expect(await record(own, runId, ['Asha'])).toEqual({ ok: true, released: 0 });
      await undo(own, (await one(own, runId, 'Asha', 'PAID')).id, 'MISTAKE');

      await sendBack(own, runId);
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'taken back']]);
      expect(await saidOfPayslips(own, runId)).toEqual({ gives: [], left: [] });
      await approve(own, runId);
      expect(await saidOfPayslips(own, runId)).toEqual({ gives: ['Asha', 'Bala', 'Chitra'], left: [] });
      expect(await record(own, runId, ['Asha'])).toEqual({ ok: true, released: 1 });
      await undo(own, (await one(own, runId, 'Asha', 'PAID')).id, 'CAME_BACK');
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'taken back'], ['Asha', 2, 'out']]);
    });

    it('and somebody who gets no money keeps theirs for the button', async () => {
      const { own, runId, chitra } = await three();
      await prisma.hrPayment.deleteMany({ where: { runId, employeeId: chitra } });
      expect(await record(own, runId, ['Asha', 'Bala'])).toEqual({ ok: true, released: 2 });
      expect(await read(own, runId)).toMatchObject({ status: 'PAID', paid: 'ALL', actions: ['release'] });
      expect((await list(own, runId, own.hr)).payslipsLeft).toEqual([{ id: chitra, name: 'Chitra', employeeCode: expect.any(String) }]);
      await hide(own, chitra);
      expect([await saidOfPayslips(own, runId, own.hr), await saidOfPayslips(own, runId)]).toEqual([{ gives: [], left: [] }, { gives: [], left: ['Chitra'] }]);
      expect(await as(own, () => payslips.release(own.owner, runId))).toEqual({ released: 1 });
      expect((await read(own, runId)).actions).toEqual([]);
      expect(await saidOfPayslips(own, runId)).toEqual({ gives: [], left: [] });
    });

    it('and a payslip without what is printed on it keeps nobody from being paid', async () => {
      const { own, runId, asha } = await three();
      await prisma.$executeRaw`UPDATE payslips SET printed = NULL WHERE run_id = ${runId}::uuid AND employee_id = ${asha}::uuid`;
      expect(await saidOfPayslips(own, runId)).toEqual({ gives: ['Bala', 'Chitra'], left: [] });
      expect(await record(own, runId, ['Asha', 'Bala'])).toEqual({ ok: true, released: 1 });
      expect(await saidOfPayslips(own, runId)).toEqual({ gives: ['Chitra'], left: ['Asha'] });
      expect((await list(own, runId)).payments.map(({ state }) => state)).toEqual(['PAID', 'PAID', 'OPEN']);
      expect(await givenOut(runId)).toEqual([['Bala', 1, 'out']]);
      expect((await read(own, runId)).actions).toEqual(['release']);
    });
  });

  it('keeps the account of the file, and a new file and a payment by hand go to that of today', async () => {
    const { own, runId, asha, bala } = await three();
    await makeFile(own, runId, ['Asha', 'Bala']);
    const { files: [{ id: first }], payments: [was] } = await list(own, runId);
    await newAccount(own, asha, '600011112222');
    await newAccount(own, bala, '600033335555');
    const changed = await one(own, runId, 'Asha');
    expect(changed).toMatchObject({
      account: { id: was.account!.id, ending: '7890' }, accountNow: { ending: '2222' }, other: 'Not the bank account that the review was about. Another account counts now than in file 1.',
    });
    // The page that shows the account of the file is an old one.
    expect(await refusedWith(as(own, () => payments.makeFile(own.hr, runId, fileOf([was], { no: 2, notPaidBy: [first] }))))).toMatchObject({
      status: 409, code: 'ACCOUNT_CHANGED', message: 'Asha has another bank account than you were shown. Check it, then make the file.', details: { people: ['Asha'] },
    });
    const { content } = await makeFile(own, runId, ['Asha'], { no: 2, notPaidBy: [first], format: 'csv' });
    expect(content.toString('utf8')).toContain('"1","New Name","600011112222","HDFC0000123","15705.00","NEFT",');
    expect((await list(own, runId)).files.map(({ no, gone }) => [no, gone])).toEqual([[2, 0], [1, 1]]);
    expect((await one(own, runId, 'Asha')).other).toBe('Not the bank account that the review was about.');

    await record(own, runId, ['Bala'], { how: 'BANK', reference: 'N1', fileId: first });
    expect(await one(own, runId, 'Bala', 'PAID')).toMatchObject({ account: { ending: '4444' } });
    await undo(own, (await one(own, runId, 'Bala', 'PAID')).id, 'MISTAKE');
    // That of the day of the payment, which was before the new one.
    await record(own, runId, ['Bala'], { how: 'BANK', reference: 'N2', notPaidBy: [first], date: '2027-02-03' });
    expect(await one(own, runId, 'Bala', 'PAID')).toMatchObject({ account: { ending: '4444' }, fileId: null });
    await undo(own, (await one(own, runId, 'Bala', 'PAID')).id, 'CAME_BACK');
    await record(own, runId, ['Bala'], { how: 'BANK', reference: 'N3' });
    expect(await one(own, runId, 'Bala', 'PAID')).toMatchObject({ account: { ending: '5555' } });
  });

  it('what was held stays held, and what was released stays released, also when the run is sent back', async () => {
    const own = await payCompany();
    const [asha] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 20_000)];
    const runId = await draft(own);
    expect(await typeHold(own, asha)).toMatchObject({ kind: 'HOLD', amount: null, number: null, reason: 'Advance is open' });
    expect(await refusedWith(typeHold(own, asha))).toMatchObject({ status: 409, code: 'ALREADY_HELD', message: 'The salary of Asha for January 2027 is held already.' });
    const reasonFor = async (user: RequestUser) => (await as(own, () => inputs.list(user, JANUARY))).people[0].inputs.map(({ kind, reason }) => [kind, reason]);
    expect([await reasonFor(own.hr), await reasonFor(own.accountant)]).toEqual([[['HOLD', 'Advance is open']], [['HOLD', null]]]);
    // The payslip is the same.
    expect(await read(own, runId)).toMatchObject({ outOfDate: false, netTotal: '33155.00' });
    expect((await as(own, () => payroll.checkRun(own.hr, runId))).lookAt.filter(({ code }) => code === 'HELD').map(({ name }) => name)).toEqual(['Asha']);

    await approve(own, runId);
    const held = await one(own, runId, 'Asha', 'HELD');
    expect(held).toMatchObject({ amount: '15705.00', reason: 'Advance is open', mayChange: true, accountNow: null });
    expect((await list(own, runId, own.accountant)).payments[0]).toMatchObject({ state: 'HELD', reason: null, mayChange: false });
    expect(await outcome(as(own, () => payments.record(own.hr, runId, recordOf([held]))))).toBe('409 PAYMENTS_CHANGED');
    const reasons = async (user: RequestUser) => (await story(own, user, { kind: 'pay' })).filter(({ action }) => action === 'PAYMENT_HELD' || action === 'PAY_INPUT_ADDED').map(({ reason }) => reason);
    expect([await reasons(own.hr), await reasons(own.accountant)]).toEqual([['Advance is open', 'Advance is open'], [null, null]]);

    await release(own, held.id);
    expect(await outcome(release(own, held.id))).toBe('409 PAYMENTS_CHANGED');
    await sendBack(own, runId);
    expect(await liveHolds(asha)).toEqual([]);
    expect(await prisma.hrPayment.count({ where: { runId } })).toBe(0);
    await approve(own, runId);
    const free = await one(own, runId, 'Asha');
    expect(free.state).toBe('OPEN');

    await hold(own, free.id, 'Keys not returned');
    await sendBack(own, runId);
    expect(await liveHolds(asha)).toEqual([{ month: parseDay('2027-01-01'), reason: 'Keys not returned', enteredById: own.hr.id }]);
    await approve(own, runId);
    expect(await one(own, runId, 'Asha', 'HELD')).toMatchObject({ reason: 'Keys not returned' });
    // The Owner is told of what HR did, and never of what they did themselves.
    const alerts = await prisma.hrOwnerAlert.findMany({ where: { companyId: own.companyId, history: { action: { startsWith: 'PAYMENT_' }, actorId: own.hr.id } }, select: { kind: true, history: { select: { action: true } } } });
    expect(alerts.map(({ kind, history: { action } }) => `${kind} ${action}`).sort()).toEqual(['PAY PAYMENT_HELD', 'PAY PAYMENT_RELEASED']);
  });

  it('a run goes back until money has moved, and its bank files stay and are counted on', async () => {
    const { own, runId } = await three();
    await makeFile(own, runId, ['Asha']);
    const { files: [{ id: first }] } = await list(own, runId);
    await sendBack(own, runId, [first]);
    expect((await story(own, own.hr, { kind: 'run' })).find(({ action }) => action === 'RUN_RETURNED')!.changes).toContainEqual({ field: 'notPaidBy', from: null, to: '1' });
    expect(await list(own, runId)).toMatchObject({ paid: 'NONE', payments: [], mayRecord: false, mayMakeFile: false, files: [{ no: 1, gone: 1 }] });
    // The file can still be uploaded, so the run has to stay.
    const { version } = await prisma.hrPayroll.findUniqueOrThrow({ where: { companyId: own.companyId } });
    expect(await outcome(as(own, () => setup.takeBackStart(own.owner, false, version)))).toBe('409 RUN_HAS_FILES');

    await approve(own, runId);
    expect(await outcome(makeFile(own, runId, ['Asha']))).toBe('409 FILES_CHANGED');
    await makeFile(own, runId, ['Asha'], { no: 2 });
    const second = (await list(own, runId)).files[0].id;
    expect(await one(own, runId, 'Asha')).toMatchObject({ fileId: second, inFiles: [second, first] });

    await record(own, runId, ['Bala']);
    expect(await refusedWith(sendBack(own, runId, [second]))).toMatchObject({ status: 409, code: 'PAYMENTS_STARTED' });
    await undo(own, (await one(own, runId, 'Bala', 'PAID')).id, 'MISTAKE');
    expect((await read(own, runId)).actions).toEqual(['return', 'release']);
    await sendBack(own, runId, [second]);
    // What was a mistake stays to be read.
    expect((await list(own, runId)).payments.map(({ state }) => state)).toEqual(['MISTAKE']);
    await approve(own, runId);
    await record(own, runId, ['Bala']);
    await undo(own, (await one(own, runId, 'Bala', 'PAID')).id, 'CAME_BACK');
    expect((await read(own, runId)).actions).toEqual(['release']);
    expect(await outcome(sendBack(own, runId))).toBe('409 PAYMENTS_STARTED');
  });

  it('a run that was approved before there were payments pays nobody, and can go back', async () => {
    const { own, runId } = await three();
    await prisma.hrPayment.deleteMany({ where: { runId } });
    expect(await list(own, runId)).toMatchObject({ made: false, paid: 'NONE', payments: [], mayRecord: false, mayMakeFile: false });
    expect(await read(own, runId)).toMatchObject({ paid: 'NONE', actions: ['return', 'release'] });
    await sendBack(own, runId);
    await approve(own, runId);
    expect((await list(own, runId)).payments).toHaveLength(3);
    const { id } = await prisma.payrollRun.create({ data: { companyId: own.companyId, periodYear: 2026, periodMonth: 11, status: 'APPROVED' } });
    expect([await outcome(list(own, id)), await outcome(as(own, () => payments.record(own.hr, id, recordOf([], { ids: [randomUUID()] }))))]).toEqual(['409 RUN_IS_SIMPLE', '409 RUN_IS_SIMPLE']);
  });

  describe('who may do it', () => {
    it('nobody but the Owner changes the own payment, also while the company has no HR role, but it stands in a first file', async () => {
      const { own, runId, asha } = await three();
      await prisma.employee.update({ where: { id: asha }, data: { userId: own.hr.id } });
      const refused = async () => {
        const line = await one(own, runId, 'Asha');
        return [await outcome(record(own, runId, ['Asha', 'Chitra'])), await outcome(hold(own, line.id))];
      };
      expect(await refused()).toEqual(['403 OWN_RECORD', '403 OWN_RECORD']);
      await flags.setEnabled(own.companyId, 'hr-office', false);
      expect(await refused()).toEqual(['403 OWN_RECORD', '403 OWN_RECORD']);
      await flags.setEnabled(own.companyId, 'hr-office', true);
      // The same for somebody who only joined the HR app with the record.
      await prisma.employee.update({ where: { id: asha }, data: { userId: null } });
      await prisma.staffLogin.create({ data: { companyId: own.companyId, employeeId: asha, phoneE164: `+9198${Math.floor(10_000_000 + Math.random() * 89_999_999)}`, userId: own.hr.id, expiresAt: new Date(), joinedAt: new Date() } });
      expect(await refused()).toEqual(['403 OWN_RECORD', '403 OWN_RECORD']);

      await makeFile(own, runId, ['Asha', 'Bala']);
      const { files: [{ id: first }] } = await list(own, runId);
      expect(await refusedWith(makeFile(own, runId, ['Asha'], { no: 2, notPaidBy: [first] }))).toMatchObject({ status: 403, code: 'OWN_RECORD', message: 'Your own salary stands in a file already. Only the Owner puts it into another one.' });
      await record(own, runId, ['Asha'], { user: own.owner, how: 'BANK', reference: 'N1', fileId: first });
      expect(await outcome(undo(own, (await one(own, runId, 'Asha', 'PAID')).id, 'MISTAKE'))).toBe('403 OWN_RECORD');
    });

    it('whoever only reads changes nothing, nor does a key or support, and another company finds nothing', async () => {
      const { own, runId } = await three();
      const line = await one(own, runId, 'Asha');
      for (const mark of [{ apiKeyId: 'k' }, { supportSessionId: 's' }]) {
        const user = { ...own.owner, ...mark };
        expect(await list(own, runId, user)).toMatchObject({ mayRecord: false, mayMakeFile: false, payments: [{ mayChange: false, mayPutInFile: false }, {}, {}] });
        const works = [() => record(own, runId, ['Asha'], { user }), () => makeFile(own, runId, ['Asha'], { user }), () => hold(own, line.id, 'x', [], user), () => release(own, line.id, user), () => undo(own, line.id, 'MISTAKE', { user })];
        for (const work of works) expect(await outcome(work())).toBe('403');
      }
      const reader = await list(own, runId, own.accountant);
      expect(reader).toMatchObject({ mayRecord: false, mayMakeFile: false, seesAccounts: false });
      expect(reader.payments.every(({ account, accountNow, upi, problem }) => !account && !accountNow && !upi && !problem)).toBe(true);

      const other = await payCompany();
      const gone = [refusedWith(list(other, runId)), refusedWith(as(other, () => payments.record(other.hr, runId, recordOf([line])))), refusedWith(as(other, () => payments.makeFile(other.hr, runId, fileOf([line])))), refusedWith(hold(other, line.id)), refusedWith(undo(other, line.id, 'MISTAKE'))];
      expect((await Promise.all(gone)).map(({ status, message }) => [status, message])).toEqual([[404, 'Payroll run not found'], [404, 'Payroll run not found'], [404, 'Payroll run not found'], [404, 'Payment not found.'], [404, 'Payment not found.']]);
    });

    it('goes on while the new payroll is switched off, because people have to be paid', async () => {
      const { own, runId } = await three();
      await flags.setEnabled(own.companyId, 'hr-payroll', false);
      await makeFile(own, runId, ['Asha']);
      const { files: [{ id: first }] } = await list(own, runId);
      const bala = await one(own, runId, 'Bala');
      await hold(own, bala.id);
      await release(own, bala.id);
      await record(own, runId, ['Asha'], { how: 'BANK', reference: 'N1', fileId: first });
      await undo(own, (await one(own, runId, 'Asha', 'PAID')).id, 'CAME_BACK');
      expect(await record(own, runId, ['Asha', 'Bala', 'Chitra'])).toEqual({ ok: true, released: 2 });
      expect(await read(own, runId)).toMatchObject({ status: 'PAID', paid: 'ALL', actions: [] });
      expect(await givenOut(runId)).toEqual([['Asha', 1, 'out'], ['Bala', 1, 'out'], ['Chitra', 1, 'out']]);
      expect(await outcome(sendBack(own, runId))).toBe('409 PAYROLL_PAUSED');
    });
  });

  describe('hidden pay', () => {
    const HIDDEN = /Bala|17450\.00|41880\.00|33155\.00/;
    /** Everything about the runs that this reader can ask for. */
    const everything = async (of: Own, runId: string, user: RequestUser) =>
      JSON.stringify([await list(of, runId, user), await read(of, runId, user), await as(of, () => payroll.listRuns(user, { types: 'ALL' })), await story(of, user, { kind: 'run' })]);

    it('in a file does not keep HR from being told that somebody else has left it', async () => {
      const { own, runId, bala } = await three();
      await makeFile(own, runId, ['Asha', 'Bala', 'Chitra']);
      const { files: [{ id: first }] } = await list(own, runId);
      await hide(own, bala);
      await record(own, runId, ['Asha'], { notPaidBy: [first] });
      expect((await list(own, runId)).files).toMatchObject([{ people: 3, gone: 1 }]);
      for (const user of [own.hr, own.accountant]) expect((await list(own, runId, user)).files).toMatchObject([{ people: null, total: null, gone: 1 }]);
      // What the Owner does with the hidden payment changes nothing there.
      await record(own, runId, ['Bala'], { user: own.owner, notPaidBy: [first] });
      expect((await list(own, runId)).files).toMatchObject([{ gone: 2 }]);
      expect((await list(own, runId, own.hr)).files).toMatchObject([{ gone: 1 }]);
    });

    it('of somebody in a run of HR is a payment that only the Owner knows of', async () => {
      const { own, runId, bala } = await three();
      await makeFile(own, runId, ['Asha', 'Bala']);
      const { files: [{ id: first }] } = await list(own, runId);
      const line = await one(own, runId, 'Bala');
      await hide(own, bala);
      for (const user of [own.hr, own.accountant]) {
        const seen = await list(own, runId, user);
        expect(seen).toMatchObject({ withOwner: true, total: null, payments: [{ employee: { name: 'Asha' } }, { employee: { name: 'Chitra' } }], files: [{ id: first, people: null, total: null, gone: 0 }] });
        expect(await everything(own, runId, user)).not.toMatch(HIDDEN);
      }
      // As an id that does not exist.
      const steps = (id: string) => [
        refusedWith(as(own, () => payments.record(own.hr, runId, recordOf([line], { ids: [id] })))), refusedWith(as(own, () => payments.makeFile(own.hr, runId, fileOf([line], { no: 2, payments: [{ id, bankAccountId: randomUUID() }] })))),
        refusedWith(hold(own, id)), refusedWith(release(own, id)), refusedWith(undo(own, id, 'MISTAKE')),
      ];
      expect(await Promise.all(steps(line.id))).toEqual(await Promise.all(steps(randomUUID())));

      await record(own, runId, ['Asha'], { how: 'BANK', reference: 'N1', fileId: first });
      expect(await record(own, runId, ['Chitra'])).toEqual({ ok: true, released: 1 });
      expect(await list(own, runId, own.hr)).toMatchObject({ paid: 'ALL' });
      expect(await read(own, runId, own.hr)).toMatchObject({ status: 'APPROVED', paid: 'ALL', actions: [] });
      expect(await read(own, runId)).toMatchObject({ status: 'APPROVED', paid: 'PART', actions: ['release'] });

      await makeFile(own, runId, ['Bala'], { user: own.owner, notPaidBy: [first] });
      const { files } = await list(own, runId);
      expect(files.map(({ no, own: isOwn }) => [no, isOwn])).toEqual([[1, true], [1, false]]);
      expect((await list(own, runId, own.hr)).files).toHaveLength(1);
      const ownFile = files[0].id;
      expect(await record(own, runId, ['Bala'], { user: own.owner, how: 'BANK', reference: 'SECRET-9', fileId: ownFile })).toEqual({ ok: true, released: 1 });
      expect(await read(own, runId)).toMatchObject({ status: 'PAID', paid: 'ALL' });
      expect(await read(own, runId, own.hr)).toMatchObject({ status: 'PAID', paymentDate: null, paymentReference: null });
      for (const user of [own.hr, own.accountant]) {
        const told = `${await everything(own, runId, user)} ${JSON.stringify(await story(own, user, { kind: 'pay' }))}`;
        expect(told).not.toMatch(/Bala|17450\.00|41880\.00|SECRET-9|fileOwn|notPaidByOwn/);
        expect((await story(own, user, { kind: 'run' })).find(({ action }) => action === 'RUN_PAID')!.changes.map(({ field }) => field)).toEqual(['period']);
      }
      // One line for the file of HR and two for the payments of HR. Of what the Owner did with hidden pay there is none.
      expect(await prisma.auditLog.count({ where: { companyId: own.companyId, entityType: 'PAYROLL_PAYMENT' } })).toBe(3);

      // Shown again: others see the payment, and leave it to the Owner. They are told of no file, or they would take it for one of their own.
      await hide(own, bala, false);
      const shown = (await list(own, runId, own.hr)).payments.find(({ employee }) => employee.name === 'Bala')!;
      expect(shown).toMatchObject({ state: 'PAID', mayChange: false, fileId: null, inFiles: [first], account: null, other: 'The Owner has made a bank file with this person, so the Owner goes on with this payment.' });
      expect(await outcome(undo(own, shown.id, 'MISTAKE'))).toBe('403 OWNER_ONLY');
      expect((await story(own, own.hr, { kind: 'pay' })).some(({ action, employee }) => action === 'PAYMENT_PAID' && employee?.name === 'Bala')).toBe(false);
      await undo(own, shown.id, 'MISTAKE', { user: own.owner });
      const again = await one(own, runId, 'Bala');
      expect(again).toMatchObject({ fileId: ownFile });
      expect(await outcome(as(own, () => payments.record(own.hr, runId, recordOf([again]))))).toBe('403 OWNER_ONLY');
      expect(await outcome(as(own, () => payments.makeFile(own.hr, runId, fileOf([again], { no: 2 }))))).toBe('403 OWNER_ONLY');
      expect(await outcome(hold(own, again.id))).toBe('403 OWNER_ONLY');
      expect(await refusedWith(record(own, runId, ['Bala'], { user: own.owner }))).toMatchObject({ code: 'IN_A_FILE', message: expect.stringContaining('Bala stands in your own file 1.') });
      // By hand, and the word of the Owner about the own file stays in the history without telling others.
      await record(own, runId, ['Bala'], { user: own.owner, notPaidBy: [ownFile] });
      const lineFor = async (user: RequestUser) => (await story(own, user, { kind: 'pay' })).find(({ action, employee }) => action === 'PAYMENT_PAID' && employee?.name === 'Bala')!.changes.map(({ field }) => field);
      expect([await lineFor(own.owner), await lineFor(own.hr)]).toEqual([['amount', 'how', 'paidOn', 'notPaidByOwn'], ['amount', 'how', 'paidOn']]);
    });

    it('has files of its own, apart from everybody else', async () => {
      const { own, runId, bala } = await three();
      await hide(own, bala);
      expect(await refusedWith(makeFile(own, runId, ['Asha', 'Bala'], { user: own.owner }))).toMatchObject({ status: 400, message: 'Make a file of their own for the people whose pay you hid.', details: { field: 'payments' } });
      expect((await makeFile(own, runId, ['Bala'], { user: own.owner })).name).toBe('salaries-2027-01-own-file-1.xlsx');
      expect((await makeFile(own, runId, ['Asha', 'Chitra'])).name).toBe('salaries-2027-01-file-1.xlsx');
      // HR sees no gap in the numbers.
      expect((await list(own, runId, own.hr)).files.map(({ no }) => no)).toEqual([1]);
    });

    it('a run of the Owner is not there for anybody else', async () => {
      const own = await payCompany();
      await paid(own, 'Asha', 18_000);
      const farid = await paid(own, 'Farid', 40_000, { esi: 'OUT', account: '500077778888' });
      await hide(own, farid);
      const runId = await approved(own, true);
      at('2027-02-04');
      const mine = await list(own, runId);
      expect(mine).toMatchObject({ made: true, total: '37000.00', payments: [{ employee: { name: 'Farid' }, isHidden: true }] });
      const [line] = mine.payments;
      const answers = (run: string, id: string) => Promise.all([
        refusedWith(list(own, run, own.hr)), refusedWith(as(own, () => payments.record(own.hr, run, recordOf([line], { ids: [id] })))), refusedWith(as(own, () => payments.makeFile(own.hr, run, fileOf([line], { payments: [{ id, bankAccountId: randomUUID() }] })))),
        refusedWith(hold(own, id)), refusedWith(release(own, id)), refusedWith(undo(own, id, 'MISTAKE')),
      ]);
      const said = await answers(runId, line.id);
      expect(said).toEqual(await answers(randomUUID(), randomUUID()));
      expect(said.map(({ status }) => status)).toEqual(Array(6).fill(404));

      expect((await makeFile(own, runId, ['Farid'], { user: own.owner })).name).toBe('salaries-2027-01-own-file-1.xlsx');
      const { files: [{ id: fileId }] } = await list(own, runId);
      expect(await record(own, runId, ['Farid'], { user: own.owner, how: 'BANK', reference: 'N1', fileId })).toEqual({ ok: true, released: 1 });
      expect(await prisma.payslipVersion.findMany({ where: { runId }, select: { employeeId: true, version: true, ownerOnly: true } })).toEqual([{ employeeId: farid, version: 1, ownerOnly: true }]);
      expect(await prisma.hrHistory.findMany({ where: { runId, action: 'PAYSLIP_RELEASED' }, select: { employeeId: true, ownerOnly: true } })).toEqual([{ employeeId: farid, ownerOnly: true }]);
      expect((await as(own, () => payroll.exportRun(own.owner, runId))).filename).toBe('payroll-2027-01-own.csv');
      expect(await prisma.auditLog.count({ where: { companyId: own.companyId, entityId: runId } })).toBe(0);
      expect(JSON.stringify([await story(own, own.hr), await as(own, () => payroll.listRuns(own.hr, { types: 'ALL' }))])).not.toMatch(new RegExp(`${runId}|37000\\.00`));
      expect((await story(own, own.owner)).filter(({ runId: of }) => of === runId).map(({ action }) => action)).toEqual(expect.arrayContaining(['PAYMENT_PAID', 'PAYMENT_FILE_MADE', 'RUN_PAID', 'RUN_EXPORTED']));
    });
  });

  it('an unpaid run stands on Home from the day after its pay was due, and a held salary on every day', async () => {
    const { own, runId } = await three();
    const late = async (day: string) => {
      at(day);
      const { late: rows } = await as(own, () => home.blocks(own.owner, { companyId: own.companyId, now: new Date(), timeZone: 'Asia/Kolkata', everybody: [] }));
      return rows.map(({ id, type, due, open: toPay, held }) => [id, type, due, toPay, held]);
    };
    expect(await late('2027-02-05')).toEqual([]);
    expect(await late('2027-02-06')).toEqual([[runId, 'MONTHLY', '2027-02-05', 3, 0]]);
    at('2027-02-04');
    await hold(own, (await one(own, runId, 'Asha')).id);
    expect(await late('2027-02-04')).toEqual([[runId, 'MONTHLY', '2027-02-05', 2, 1]]);
    await release(own, (await one(own, runId, 'Asha', 'HELD')).id);
    await record(own, runId, ['Asha', 'Bala', 'Chitra']);
    expect(await late('2027-02-06')).toEqual([]);
  });

  it('no number of an account and no amount leaves the places that are made for them', async () => {
    const { own, runId } = await three();
    await makeFile(own, runId, ['Asha', 'Bala', 'Chitra']);
    const { files: [{ id: fileId }] } = await list(own, runId);
    await record(own, runId, ['Asha', 'Bala', 'Chitra'], { how: 'BANK', reference: 'REF-77', fileId });
    const log = JSON.stringify(await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_PAYMENT' } }));
    expect(log).toContain('PAYMENT_FILE_MADE');
    expect(log).not.toMatch(/001234567890|500033334444|15705|41880|REF-77|Asha/);
    const kept = JSON.stringify([await prisma.hrHistory.findMany({ where: { companyId: own.companyId } }), await prisma.hrPaymentFile.findMany({ where: { runId } }), await list(own, runId)]);
    expect(kept).not.toMatch(/001234567890|500033334444|500055556666/);
  });

  it('reads the payments of many people in as many queries as those of a few', async () => {
    const { own, runId } = await three();
    const few = await queries.of(() => list(own, runId, own.hr));
    const now = new Date();
    for (let i = 0; i < 27; i += 1) {
      const { id: employeeId } = await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: `M-${++seq}`, name: `Person ${i}` } });
      await prisma.hrPayment.create({ data: { companyId: own.companyId, runId, employeeId, amount: 100, changedById: own.hr.id, changedAt: now, createdAt: now } });
    }
    const many = await queries.of(async () => expect((await list(own, runId, own.hr)).payments).toHaveLength(30));
    expect(many).toBe(few);
  });
});

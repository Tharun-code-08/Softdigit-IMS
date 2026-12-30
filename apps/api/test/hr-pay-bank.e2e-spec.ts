import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, type Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { payrollPortStub } from '../src/common/ledger-port/payroll-port.testing';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { FeatureFlagsService } from '../src/common/workflow-engine/ops/feature-flags.service';
import { AuditService } from '../src/modules/audit/audit.service';
import { saveSealed, sealedNumber } from '../src/modules/employees/employee-secrets';
import { HrHistoryService } from '../src/modules/employees/hr-history.service';
import { HrOwnerAlertsService } from '../src/modules/hr-owner-alerts/hr-owner-alerts.service';
import { BankConnectionService } from '../src/modules/payroll/bank/bank-connection.service';
import { BankPayService } from '../src/modules/payroll/bank/bank-pay.service';
import { BankResults } from '../src/modules/payroll/bank/bank-results';
import { BankWorker } from '../src/modules/payroll/bank/bank-worker.service';
import type { ReleaseToBankDto, SaveBankConnectionDto } from '../src/modules/payroll/bank/bank.dto';
import { BankConnectors } from '../src/modules/payroll/bank/banks';
import { PretendBank } from '../src/modules/payroll/bank/pretend-bank';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import type { RunPaymentDto } from '../src/modules/payroll/payments/run-payments.dto';
import { RunPaymentsService } from '../src/modules/payroll/payments/run-payments.service';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';
import { freeFromTax, payReady, sendForReview, setCovers, startedFrom } from './helpers/pay-ready';

/** Paying a run from the company's bank, with the pretend bank, on a real database (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('Salaries paid from the bank (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let flags: FeatureFlagsService;
  let port: ReturnType<typeof payrollPortStub>;
  let payroll: PayrollService;
  let payments: RunPaymentsService;
  let bank: PretendBank;
  let connections: BankConnectionService;
  let pay: BankPayService;
  let worker: BankWorker;
  let history: HrHistoryService;
  const quiet = { begin: jest.fn(async () => undefined) };
  const companies: string[] = [];
  let seq = 0;
  const saved = { keys: process.env.SECRET_VAULT_KEYS, active: process.env.SECRET_VAULT_ACTIVE_KEY, bank: process.env.BANK_PAY_KEY };
  jest.setTimeout(180_000);

  const JANUARY = '2027-01';
  const IFSC = 'HDFC0000123';
  type Own = { companyId: string; shopId: string; owner: RequestUser; hr: RequestUser; accountant: RequestUser; basic: string };

  const at = (day: string) => jest.useFakeTimers({ now: new Date(`${day}T06:30:00.000Z`), doNotFake: ['hrtime', 'nextTick', 'performance', 'queueMicrotask', 'setImmediate', 'clearImmediate', 'setInterval', 'clearInterval', 'setTimeout', 'clearTimeout'] });
  const as = <T>({ companyId }: Pick<Own, 'companyId'>, call: () => Promise<T>) => {
    jest.setSystemTime(Date.now() + 1);
    return TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await call());
  };

  beforeAll(async () => {
    process.env.SECRET_VAULT_KEYS = `bp-${tag}:${Buffer.alloc(32, tag).toString('base64')}`;
    delete process.env.SECRET_VAULT_ACTIVE_KEY;
    process.env.BANK_PAY_KEY = `bank-key-of-${tag}`;
    prisma = new PrismaService();
    await prisma.$connect();
    flags = new FeatureFlagsService({ get: () => undefined } as never, prisma, { get: async () => null, set: async () => 'OK', del: async () => 1 } as never);
    history = new HrHistoryService(prisma, new HrOffice(flags));
  });
  beforeEach(async () => {
    at('2027-02-02');
    // Each test has a bank of its own, and no row of an earlier one is asked about again.
    await prisma.hrBankAttempt.updateMany({ where: { companyId: { in: companies } }, data: { nextCheckAt: null } });
    const audit = new AuditService(prisma);
    port = payrollPortStub();
    const books = new PayrollBooks(port);
    bank = new PretendBank();
    const connectors = new BankConnectors([bank]);
    payroll = new PayrollService(prisma, audit, new HrOffice(flags), books);
    payments = new RunPaymentsService(prisma, audit, payroll, quiet as never, books);
    const results = new BankResults(prisma, audit, payroll, quiet as never, books);
    connections = new BankConnectionService(prisma, audit, connectors);
    pay = new BankPayService(prisma, audit, payroll, payments, books, connectors, flags, results, quiet as never);
    worker = new BankWorker(prisma, flags, connectors, results);
  });
  afterEach(() => {
    jest.useRealTimers();
    jest.restoreAllMocks();
  });
  afterAll(async () => {
    for (const [name, value] of [['SECRET_VAULT_KEYS', saved.keys], ['SECRET_VAULT_ACTIVE_KEY', saved.active], ['BANK_PAY_KEY', saved.bank]] as const) {
      if (value === undefined) delete process.env[name];
      else process.env[name] = value;
    }
    if (!prisma) return;
    const ofTests = { where: { companyId: { in: companies } } };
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
    const { id, email } = await prisma.user.create({ data: { name, email: `bp-${tag.toLowerCase()}-u${++seq}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.companyMembership.create({ data: { userId: id, companyId, roleId, isHr: marks.isHr } });
    return { id, email, role, shopId: null, companyId, tenantShopIds: [], permissions: RIGHTS, ...marks };
  }
  /** Registered for PF and ESI since October 2026. The new payroll makes the runs from January 2027 on. */
  async function payCompany(): Promise<Own> {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `BP${tag}${++seq}`, companyName: `Bank pay ${tag} ${seq}` } });
    companies.push(companyId);
    const [owner, hr] = [await login(companyId, 'Suganya', RoleName.OWNER), await login(companyId, 'Meena', RoleName.SALES, { isHr: true })];
    const accountant = await login(companyId, 'Kavin', RoleName.ACCOUNTANT, { permissions: ['employee:read', 'payroll:read'] });
    const { id: shopId } = await prisma.shop.create({ data: { companyId, shopNumber: `BP-${tag}-${++seq}`, shopName: 'Main', address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `bp-${tag.toLowerCase()}-${seq}@e2e.local` } });
    const { basic } = await payReady(prisma, flags, { companyId, shopId, userId: owner.id }, { place: 'TOWN' });
    await startedFrom(prisma, companyId, JANUARY);
    return { companyId, shopId, owner, hr, accountant, basic: basic.id };
  }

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
  const draft = async (of: Own) => {
    const { id } = await as(of, () => payroll.createRun(of.owner, { periodYear: 2027, periodMonth: 1 }));
    await as(of, () => payroll.generate(of.owner, id));
    return id;
  };
  const approved = async (of: Own) => {
    const id = await draft(of);
    await as(of, () => sendForReview(payroll, of.owner, id));
    const { netTotal, reviewedAt } = await prisma.payrollRun.findUniqueOrThrow({ where: { id } });
    await as(of, () => payroll.approve(of.owner, id, { expectedNetTotal: netTotal.toFixed(2), reviewedAt: reviewedAt!.toISOString() }));
    return id;
  };
  const LOGIN: SaveBankConnectionDto = { bank: 'PRETEND', account: '111122223333', ifsc: IFSC, monthlyLimit: '1000000', isOn: true };
  const connect = async (of: Own, more: Partial<SaveBankConnectionDto> = {}) => {
    await flags.setEnabled(of.companyId, 'hr-bank-pay', true);
    await as(of, () => connections.save(of.owner, { ...LOGIN, ...more }));
    await as(of, () => connections.test(of.owner));
  };
  /** Asha with 15,705.00 and Bala with 17,450.00 to be paid, approved on 2 February. It is the 4th now, and the bank is connected. */
  async function two(more: Partial<SaveBankConnectionDto> = {}) {
    const own = await payCompany();
    const [asha, bala] = [await paid(own, 'Asha', 18_000), await paid(own, 'Bala', 20_000, { account: '500033334444' })];
    const runId = await approved(own);
    at('2027-02-04');
    await connect(own, more);
    return { own, runId, asha, bala };
  }

  const list = (of: Own, runId: string) => as(of, () => payments.of(of.owner, runId));
  const linesOf = async (of: Own, runId: string, state: RunPaymentDto['state'], ...names: string[]) =>
    (await list(of, runId)).payments.filter((line) => line.state === state && (!names.length || names.includes(line.employee.name)));
  const sumOf = (lines: { amount: string }[]) => (lines.reduce((sum, { amount }) => sum + Math.round(Number(amount) * 100), 0) / 100).toFixed(2);
  const releaseOf = async (of: Own, runId: string, names: string[], more: Partial<ReleaseToBankDto> = {}): Promise<ReleaseToBankDto> => {
    const lines = await linesOf(of, runId, 'OPEN', ...names);
    const about = await as(of, () => pay.about(of.owner, runId));
    return {
      payments: lines.map(({ id, accountNow }) => ({ id, bankAccountId: accountNow?.id ?? randomUUID() })), expectedTotal: sumOf(lines), notPaidBy: [],
      firstTime: about.bank?.firstTime ?? [], ...more,
    };
  };
  const send = async (of: Own, runId: string, names: string[] = [], more: Partial<ReleaseToBankDto> = {}) => {
    const dto = await releaseOf(of, runId, names, more);
    return as(of, () => pay.release(of.owner, runId, dto));
  };
  /** The worker comes round, so many minutes later. */
  const turn = async (minutes = 6) => {
    jest.setSystemTime(Date.now() + minutes * 60_000);
    await worker.run(new Date());
  };
  const attemptsOf = (of: Own) => prisma.hrBankAttempt.findMany({ where: { companyId: of.companyId }, orderBy: [{ queuedAt: 'asc' }, { id: 'asc' }] });
  const statesOfPayments = async (runId: string) =>
    (await prisma.hrPayment.findMany({ where: { runId }, include: { employee: { select: { name: true } } }, orderBy: [{ employee: { name: 'asc' } }, { createdAt: 'asc' }, { id: 'asc' }] })).map((line) => `${line.employee.name} ${line.state}`);
  const runState = async (runId: string) => (await prisma.payrollRun.findUniqueOrThrow({ where: { id: runId } })).status;
  const outcome = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => {
    if (!error.getStatus) throw error;
    const { code, details } = error.getResponse() as { code?: string; details?: { field?: string } };
    return [error.getStatus(), code ?? details?.field].filter(Boolean).join(' ');
  });

  it('is connected and released by the Owner alone, after a test, within the limit and with new accounts ticked', async () => {
    const own = await payCompany();
    await paid(own, 'Asha', 18_000);
    const runId = await approved(own);
    at('2027-02-04');
    await flags.setEnabled(own.companyId, 'hr-bank-pay', true);
    expect(await outcome(as(own, () => connections.save(own.hr, LOGIN)))).toBe('403 OWNER_ONLY');
    expect(await outcome(as(own, () => connections.save(own.owner, { ...LOGIN, account: undefined })))).toBe('400 account');
    expect(await outcome(send(own, runId))).toBe('409 BANK_NOT_CONNECTED');
    await as(own, () => connections.save(own.owner, { ...LOGIN, monthlyLimit: '100' }));
    // Saved, not tested.
    expect(await outcome(send(own, runId))).toBe('409 BANK_NOT_CONNECTED');
    const stored = await prisma.hrBankConnection.findUniqueOrThrow({ where: { companyId: own.companyId } });
    expect(stored).toMatchObject({ accountEnding: '3333', testedAt: null });
    expect(stored.sealed).not.toContain('111122223333');
    expect(await as(own, () => connections.test(own.owner))).toMatchObject({ ok: true });

    const dto = await releaseOf(own, runId, []);
    expect(dto.firstTime).toHaveLength(1);
    expect(await outcome(as(own, () => pay.release(own.hr, runId, dto)))).toBe('403 OWNER_ONLY');
    expect(await outcome(as(own, () => pay.release(own.owner, runId, { ...dto, firstTime: [] })))).toBe('409 FIRST_PAYMENT_TO_ACCOUNT');
    expect(await outcome(as(own, () => pay.release(own.owner, runId, dto)))).toBe('409 OVER_BANK_LIMIT');
    expect(await statesOfPayments(runId)).toEqual(['Asha OPEN']);
    expect(await attemptsOf(own)).toEqual([]);
  });

  it('writes down what is to be sent, keeps the run open while it is with the bank, and calls no bank', async () => {
    const { own, runId } = await two();
    const dto = await releaseOf(own, runId, []);
    expect(await as(own, () => pay.release(own.owner, runId, dto))).toEqual({ ok: true, sent: 2 });
    expect(await outcome(as(own, () => pay.release(own.owner, runId, dto)))).toBe('409 PAYMENTS_CHANGED');
    expect(await statesOfPayments(runId)).toEqual(['Asha SENT', 'Bala SENT']);
    const attempts = await attemptsOf(own);
    expect(attempts.map(({ state }) => state)).toEqual(['QUEUED', 'QUEUED']);
    expect(attempts.every(({ reference }) => /^SAL2701[0-9A-F]{10}$/.test(reference))).toBe(true);
    expect(bank.sent).toEqual([]);

    const [line] = await linesOf(own, runId, 'SENT', 'Asha');
    expect(line).toMatchObject({ mayChange: false, mayPutInFile: false, bank: { status: 'QUEUED' } });
    expect((await list(own, runId)).payslipsLeft).toEqual([]);
    expect(await outcome(as(own, () => payments.hold(own.hr, line.id, { reason: 'x', notPaidBy: [] })))).toBe('409 PAYMENTS_CHANGED');
    expect(await outcome(as(own, () => payments.record(own.hr, runId, { ids: [line.id], how: 'CASH', date: '2027-02-04', reference: null, fileId: null, notPaidBy: [], expectedTotal: line.amount })))).toBe('409 PAYMENTS_CHANGED');
    expect(await outcome(as(own, () => payroll.returnToDraft(own.owner, runId, { reason: 'Once more', status: 'APPROVED' })))).toBe('409 WITH_THE_BANK');
    expect(await outcome(as(own, () => pay.answer(own.owner, line.id, { as: 'NOT_PAID', date: '2027-02-04', reason: 'x' })))).toBe('409 STILL_SENDING');
    expect(await outcome(as(own, () => connections.save(own.owner, { ...LOGIN, account: '999988887777' })))).toBe('409 BANK_PAYMENTS_OPEN');
    // The limit and the switch of the connection can change at any time.
    expect(await outcome(as(own, () => connections.save(own.owner, { ...LOGIN, monthlyLimit: '2000000' })))).toBe('done');
  });

  it('records what the bank paid: the payslips go out, the run is paid and the history says who released it', async () => {
    const { own, runId } = await two();
    await send(own, runId);
    await turn(0);
    expect((await attemptsOf(own)).map(({ state }) => state)).toEqual(['AT_BANK', 'AT_BANK']);
    expect(await statesOfPayments(runId)).toEqual(['Asha SENT', 'Bala SENT']);
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala PAID']);
    expect(await runState(runId)).toBe('PAID');
    expect(bank.sent).toHaveLength(2);
    const [first] = await prisma.hrPayment.findMany({ where: { runId } });
    expect(first).toMatchObject({ how: 'BANK', reference: expect.stringMatching(/^UTRE/) });
    expect(await prisma.payslipVersion.count({ where: { runId } })).toBe(2);
    const actions = (await as(own, () => history.list(own.owner, { take: 100 }))).data.map(({ action }) => action);
    expect(actions).toEqual(expect.arrayContaining(['PAYMENT_SENT', 'PAYMENT_PAID', 'RUN_PAID']));
    // Watched for some days, then left alone.
    await turn(8 * 24 * 60);
    expect((await attemptsOf(own)).map(({ nextCheckAt }) => nextCheckAt)).toEqual([null, null]);
  });

  it('gives a refused payment back, and pays it once when it is released again under the same reference', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'REJECTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha OPEN', 'Bala OPEN']);
    const [refusal] = await attemptsOf(own);
    expect(refusal).toMatchObject({ state: 'REJECTED', nextCheckAt: null, entryId: 'E1' });
    expect((await linesOf(own, runId, 'OPEN', 'Asha'))[0].bank).toMatchObject({ status: 'REJECTED' });

    bank.settlesAs = 'PAID';
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    expect(bank.sent).toEqual([refusal.reference, refusal.reference]);
    expect(bank.paidCount(refusal.reference)).toBe(1);
  });

  // Not it.each: the setup of these tests gives its database access to `it` alone.
  for (const [what, fail] of [['arrived and the answer was lost', 'after'], ['never arrived', 'before']] as const) it(`pays once when the instruction ${what}`, async () => {
    const { own, runId } = await two();
    bank.failNext = fail;
    await send(own, runId, ['Asha']);
    await turn(0);
    const [attempt] = await attemptsOf(own);
    expect(attempt.state).toBe('SENDING');
    for (let i = 0; i < 4; i++) await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    // Once at the bank, whether it took the first one or the second.
    expect(bank.sent).toHaveLength(1);
    expect(bank.paidCount(attempt.reference)).toBe(1);
  });

  it('does not send again what the bank may not recognise as sent before', async () => {
    const { own, runId } = await two();
    bank.resendWithinMs = 60_000;
    bank.failNext = 'before';
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    await turn();
    expect(bank.sent).toEqual([]);
    expect((await attemptsOf(own))[0]).toMatchObject({ state: 'AT_BANK', message: expect.stringContaining('does not know') });
    const [line] = await linesOf(own, runId, 'SENT', 'Asha');
    await as(own, () => pay.answer(own.owner, line.id, { as: 'NOT_PAID', date: '2027-02-04', reason: 'Not on the statement' }));
    expect(await statesOfPayments(runId)).toEqual(['Asha OPEN', 'Bala OPEN']);
  });

  it('does not send a second instruction while the bank still holds the first, whatever the Owner said', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    const [line] = await linesOf(own, runId, 'SENT', 'Asha');
    await as(own, () => pay.answer(own.owner, line.id, { as: 'NOT_PAID', date: '2027-02-04', reason: 'I saw nothing' }));
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    const [{ reference }] = await attemptsOf(own);
    expect(bank.sent).toEqual([reference]);
    bank.say(reference, { status: 'PAID' });
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    expect(bank.paidCount(reference)).toBe(1);
  });

  it('takes a payment back that the bank returns, to be paid under a new reference', async () => {
    const { own, runId } = await two();
    await send(own, runId);
    await turn(0);
    await turn();
    const attempts = await attemptsOf(own);
    const [asha] = await linesOf(own, runId, 'PAID', 'Asha');
    expect(await outcome(as(own, () => payments.undo(own.owner, asha.id, { as: 'MISTAKE', date: '2027-02-04', reason: 'x' })))).toBe('409 PAID_BY_BANK');
    bank.say(attempts.find(({ paymentId }) => paymentId === asha.id)!.reference, { status: 'RETURNED', message: 'Account closed' });
    await turn(24 * 60 + 1);
    expect(await statesOfPayments(runId)).toEqual(['Asha CAME_BACK', 'Asha OPEN', 'Bala PAID']);
    expect(await runState(runId)).toBe('APPROVED');
    await send(own, runId, ['Asha']);
    const references = (await attemptsOf(own)).map(({ reference }) => reference);
    expect(new Set(references).size).toBe(3);
  });

  it('records both when the money is back before anybody heard that it was paid', async () => {
    const { own, runId } = await two();
    await send(own, runId, ['Asha']);
    await turn(0);
    bank.say((await attemptsOf(own))[0].reference, { status: 'RETURNED' });
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha CAME_BACK', 'Asha OPEN', 'Bala OPEN']);
    expect((await attemptsOf(own))[0]).toMatchObject({ state: 'RETURNED', nextCheckAt: null });
  });

  it('makes one new payment when somebody has said that it came back before the bank does', async () => {
    const { own, runId } = await two();
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    const [line] = await linesOf(own, runId, 'PAID', 'Asha');
    await as(own, () => payments.undo(own.owner, line.id, { as: 'CAME_BACK', date: '2027-02-04', reason: 'On the statement' }));
    bank.say((await attemptsOf(own))[0].reference, { status: 'RETURNED' });
    await turn(24 * 60 + 1);
    expect(await statesOfPayments(runId)).toEqual(['Asha CAME_BACK', 'Asha OPEN', 'Bala OPEN']);
  });

  it('sends nothing once paying from the bank is switched off, and gives the payments back', async () => {
    const { own, runId } = await two();
    await send(own, runId);
    await flags.setEnabled(own.companyId, 'hr-bank-pay', false);
    await turn(0);
    expect(await statesOfPayments(runId)).toEqual(['Asha OPEN', 'Bala OPEN']);
    expect(bank.sent).toEqual([]);
  });

  it('sends once when two workers come at the same time', async () => {
    const { own, runId } = await two();
    await send(own, runId);
    await Promise.all([worker.run(new Date()), worker.run(new Date())]);
    expect(bank.sent).toHaveLength(2);
    expect(new Set(bank.sent).size).toBe(2);
  });

  it('records the money although the books take no entry any more, and says so', async () => {
    const { own, runId } = await two();
    const account = { id: randomUUID(), name: '1121 Bank', kind: 'BANK' as const };
    port.books.mockResolvedValue({ startsOn: parseDay('2027-01-01') });
    port.moneyAccounts.mockResolvedValue({ accounts: [account], suggested: {} });
    expect(await outcome(send(own, runId))).toBe('400 booksAccountId');
    await send(own, runId, [], { booksAccountId: account.id, unpaidInBooks: true });
    await turn(0);
    port.problems.mockResolvedValue([{ code: 'PERIOD_CLOSED', day: parseDay('2027-02-28'), period: 'February 2027', state: 'LOCKED' }]);
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala PAID']);
    expect(await runState(runId)).toBe('PAID');
    expect((await attemptsOf(own))[0].message).toContain('Not entered in the books');
    expect(port.onMoneyMoved).not.toHaveBeenCalled();
  });

  const referenceAt = async (of: Own) => (await attemptsOf(of))[0].reference;
  const messageOf = async (of: Own) => (await attemptsOf(of))[0].message;
  const answerFor = async (of: Own, runId: string, state: RunPaymentDto['state'], as_: 'PAID' | 'NOT_PAID', more: { date?: string; reason?: string } = {}) => {
    const [line] = await linesOf(of, runId, state, 'Asha');
    return outcome(as(of, () => pay.answer(of.owner, line.id, { as: as_, date: '2027-02-04', ...(as_ === 'NOT_PAID' && { reason: 'Not on the statement' }), ...more })));
  };
  const undoAsMistake = async (of: Own, runId: string) => {
    const [line] = await linesOf(of, runId, 'PAID', 'Asha');
    return outcome(as(of, () => payments.undo(of.owner, line.id, { as: 'MISTAKE', date: '2027-02-05', reason: 'x' })));
  };
  const A_DAY = 24 * 60 + 1;

  it('does not give a payment back on a refusal of the second time it was sent', async () => {
    const { own, runId } = await two();
    bank.failNext = 'before';
    await send(own, runId, ['Asha']);
    await turn(0);
    const reference = await referenceAt(own);
    const refusal = new Map([[reference, { entryId: 'X1', status: 'REJECTED' as const, message: 'Not enough money' }]]);
    jest.spyOn(bank, 'send').mockResolvedValueOnce(refusal);
    await turn();
    jest.spyOn(bank, 'status').mockResolvedValue(new Map([[reference, [refusal.get(reference)!]]]));
    await turn();
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha SENT', 'Bala OPEN']);
    expect(await messageOf(own)).toContain('second time');
  });

  it('does not give a payment back when the account cannot be read for the second time', async () => {
    const { own, runId } = await two();
    bank.failNext = 'before';
    await send(own, runId, ['Asha']);
    await turn(0);
    await prisma.hrBankAccount.update({ where: { id: (await attemptsOf(own))[0].bankAccountId }, data: { ciphertext: 'spoilt' } });
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha SENT', 'Bala OPEN']);
    expect((await attemptsOf(own))[0]).toMatchObject({ state: 'AT_BANK', message: expect.stringContaining('cannot be read') });
  });

  it('records a payment that the Owner had said was not paid, when the bank pays it after all', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    expect(await answerFor(own, runId, 'SENT', 'NOT_PAID')).toBe('done');
    await turn(A_DAY);
    expect(await statesOfPayments(runId)).toEqual(['Asha OPEN', 'Bala OPEN']);
    bank.say(await referenceAt(own), { status: 'PAID' });
    await turn(A_DAY);
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    expect(await prisma.payslipVersion.count({ where: { runId } })).toBe(1);
    expect((await attemptsOf(own))[0]).toMatchObject({ state: 'PAID', byHand: false, message: expect.stringContaining('after all') });
  });

  it('says that the person may be paid twice when the bank pays what was since paid by hand', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    await answerFor(own, runId, 'SENT', 'NOT_PAID');
    const [line] = await linesOf(own, runId, 'OPEN', 'Asha');
    await as(own, () => payments.record(own.hr, runId, { ids: [line.id], how: 'CASH', date: '2027-02-04', reference: null, fileId: null, notPaidBy: [], expectedTotal: line.amount }));
    bank.say(await referenceAt(own), { status: 'PAID' });
    await turn(A_DAY);
    await turn(A_DAY);
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    expect((await prisma.hrPayment.findFirstOrThrow({ where: { runId, state: 'PAID' } })).how).toBe('CASH');
    expect((await linesOf(own, runId, 'PAID', 'Asha'))[0].bank?.message).toContain('twice');
    expect((await attemptsOf(own))[0].nextCheckAt).toBeNull();
  });

  it('cannot be told that something was not paid while the bank still waits for its approval', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    bank.say(await referenceAt(own), { status: 'AWAITING_APPROVAL' });
    await turn();
    expect(await answerFor(own, runId, 'SENT', 'NOT_PAID')).toBe('409 AT_APPROVAL');
    expect(await statesOfPayments(runId)).toEqual(['Asha SENT', 'Bala OPEN']);
  });

  it('lets a payment said to be paid be taken back only once the bank says that it did not pay it, and pays it then', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    expect(await answerFor(own, runId, 'SENT', 'PAID')).toBe('done');
    jest.setSystemTime(new Date('2027-02-05T06:30:00.000Z'));
    expect(await undoAsMistake(own, runId)).toBe('409 PAID_BY_BANK');
    bank.say(await referenceAt(own), { status: 'REJECTED' });
    await turn(A_DAY);
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    expect((await linesOf(own, runId, 'PAID', 'Asha'))[0].bank?.message).toContain('did not pay');
    expect(await undoAsMistake(own, runId)).toBe('done');
    bank.settlesAs = 'PAID';
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    await turn();
    expect((await statesOfPayments(runId)).filter((line) => line.startsWith('Asha'))).toEqual(['Asha MISTAKE', 'Asha PAID']);
  });

  it('stops sending and lets the Owner say what happened when the bank cannot be asked for an hour', async () => {
    const { own, runId } = await two();
    bank.failNext = 'after';
    jest.spyOn(bank, 'status').mockRejectedValue(new Error('down'));
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    expect(await answerFor(own, runId, 'SENT', 'PAID')).toBe('409 STILL_SENDING');
    await turn(61);
    expect((await attemptsOf(own))[0]).toMatchObject({ state: 'AT_BANK', message: expect.stringContaining('has not answered') });
    expect(await answerFor(own, runId, 'SENT', 'PAID')).toBe('done');
    expect(bank.sent).toHaveLength(1);
  });

  it('gives back what was never sent also when the connection cannot be opened', async () => {
    const { own, runId } = await two();
    await send(own, runId);
    const key = process.env.BANK_PAY_KEY;
    delete process.env.BANK_PAY_KEY;
    await flags.setEnabled(own.companyId, 'hr-bank-pay', false);
    await turn(0).finally(() => { process.env.BANK_PAY_KEY = key; });
    expect(await statesOfPayments(runId)).toEqual(['Asha OPEN', 'Bala OPEN']);
  });

  it('tells the only Owner what the bank did, also of what they released themselves', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'REJECTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Bala']);
    await turn(0);
    await turn(A_DAY);
    await turn(A_DAY);
    const told = await prisma.hrOwnerAlert.findMany({ where: { companyId: own.companyId, history: { action: { startsWith: 'PAYMENT_BANK' } } }, select: { history: { select: { action: true } } } });
    expect(told.map(({ history: line }) => line.action).sort()).toEqual(['PAYMENT_BANK_CHECK', 'PAYMENT_BANK_REFUSED']);

    const quietly = { queueFor: jest.fn(), send: jest.fn(async () => undefined), get: () => undefined };
    const alerts = new HrOwnerAlertsService(prisma, new HrOffice(flags), quietly as never, quietly as never, quietly as never);
    jest.setSystemTime(Date.now() + A_DAY * 60_000);
    await as(own, () => (alerts as unknown as { tell(companyId: string, now: Date): Promise<void> }).tell(own.companyId, new Date()));
    const messages = (await prisma.notification.findMany({ where: { companyId: own.companyId, userId: own.owner.id }, select: { message: true } })).map(({ message }) => message);
    expect(messages).toEqual(expect.arrayContaining([expect.stringContaining('was not paid by the bank'), expect.stringContaining('with your bank statement')]));
  });

  it('writes nothing into the log of the company about somebody whose pay is hidden', async () => {
    const { own, runId, asha } = await two();
    await prisma.employee.update({ where: { id: asha }, data: { payHiddenAt: new Date() } });
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    expect(await statesOfPayments(runId)).toEqual(['Asha PAID', 'Bala OPEN']);
    const logged = await prisma.auditLog.findMany({ where: { companyId: own.companyId, entityType: 'PAYROLL_PAYMENT' } });
    expect(logged).toEqual([]);
  });

  const unanswering = () => jest.spyOn(bank, 'status').mockRejectedValue(new Error('down'));

  it('does not wait for an approval for ever when the bank cannot be asked any more', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    bank.say(await referenceAt(own), { status: 'AWAITING_APPROVAL' });
    await turn();
    unanswering();
    await turn(61);
    expect((await attemptsOf(own))[0].state).toBe('AWAITING_APPROVAL');
    await turn(A_DAY);
    expect((await attemptsOf(own))[0]).toMatchObject({ state: 'AT_BANK', message: expect.stringContaining('has not answered') });
    expect(await answerFor(own, runId, 'SENT', 'NOT_PAID')).toBe('done');
  });

  it('stops asking about a paid salary after a week, also when the bank cannot be asked', async () => {
    const { own, runId } = await two();
    await send(own, runId, ['Asha']);
    await turn(0);
    await turn();
    expect((await attemptsOf(own))[0].state).toBe('PAID');
    unanswering();
    await turn(8 * A_DAY);
    expect((await attemptsOf(own))[0].nextCheckAt).toBeNull();
  });

  it('stops asking about what was said to be unpaid after a week, also when the connection cannot be opened', async () => {
    const { own, runId } = await two();
    bank.settlesAs = 'ACCEPTED';
    await send(own, runId, ['Asha']);
    await turn(0);
    expect(await answerFor(own, runId, 'SENT', 'NOT_PAID')).toBe('done');
    const key = process.env.BANK_PAY_KEY;
    delete process.env.BANK_PAY_KEY;
    await turn(8 * A_DAY).finally(() => { process.env.BANK_PAY_KEY = key; });
    expect((await attemptsOf(own))[0].nextCheckAt).toBeNull();
  });
});

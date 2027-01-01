import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { HrOffice } from '../src/common/auth/hr-office.service';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { loadChart, makePayrollAccounts } from '../src/modules/accounting/chart/payroll-accounts';
import { ChartOfAccountsService } from '../src/modules/accounting/chart/chart-of-accounts.service';
import { INDIA_STANDARD_CHART } from '../src/modules/accounting/chart/templates/india-standard';
import { LedgerPostingService } from '../src/modules/accounting/ledger/ledger-posting.service';
import { PayrollLedgerAdapter } from '../src/modules/accounting/posting/payroll-ledger.adapter';
import { AuditService } from '../src/modules/audit/audit.service';
import { BookAccountsService } from '../src/modules/payroll/books/book-accounts.service';
import { booked, slipOf } from '../src/modules/payroll/books/books.testing';
import { type BooksRun, PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import type { BookedSlip } from '../src/modules/payroll/books/salary-amounts';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PayrollService } from '../src/modules/payroll/payroll.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

type Tx = Prisma.TransactionClient;
const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);

/** The entries of payroll in the ledger of a company whose books started on 10 January 2027 (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('payroll in the books (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  let port: PayrollLedgerAdapter;
  let books: PayrollBooks;
  let accounts: BookAccountsService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  async function company({ withAccounts = true, startsOn = '2027-01-10', isActive = true } = {}) {
    const n = ++seq;
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PB${tag}${n}`, companyName: `Books ${tag} ${n}` } });
    companies.push(companyId);
    const shop = async (name: string) => (await prisma.shop.create({ data: { companyId, shopNumber: `PB-${tag}-${n}-${name}`, shopName: name, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `pb-${tag.toLowerCase()}-${n}-${name}@e2e.local` } })).id;
    const shops = { A: await shop('A'), B: await shop('B') };
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const { id: userId } = await prisma.user.create({ data: { name: 'Suganya', email: `pb-${tag.toLowerCase()}-u${n}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.accountingSettings.create({ data: { companyId, status: isActive ? 'ACTIVE' : 'SETTING_UP', chartTemplate: 'INDIA_STANDARD', booksStartDate: isActive ? parseDay(startsOn) : null } });
    await prisma.$transaction((tx) => new ChartOfAccountsService(prisma, new AuditService(prisma)).seedFromTemplate(tx, companyId, INDIA_STANDARD_CHART, userId));
    if (withAccounts) await prisma.$transaction((tx) => makePayrollAccounts(tx, companyId, userId));
    const chart = await loadChart(prisma, companyId);
    const bankId = (await prisma.glAccount.create({ data: { companyId, code: '1121', name: 'Bank', parentId: chart.find(({ code }) => code === '1120')!.id, rootType: 'ASSET', accountType: 'BANK' } })).id;
    const { id: fiscalYearId } = await prisma.fiscalYear.create({ data: { companyId, label: '2026-27', startDate: parseDay('2026-04-01'), endDate: parseDay('2027-03-31') } });
    const periods = Array.from({ length: 12 }, (_, i) => ({ companyId, fiscalYearId, periodNumber: i + 1, name: `P${i + 1}`, startDate: new Date(Date.UTC(2026, 3 + i, 1)), endDate: new Date(Date.UTC(2026, 4 + i, 0)) }));
    await prisma.accountingPeriod.createMany({ data: periods });
    await prisma.hrPayroll.create({ data: { companyId, firstMonth: parseDay('2027-01-01'), defaultShopId: shops.A, version: 1, changedById: userId, changedAt: new Date() } });

    const user = (role: RoleName, permissions = ['payroll:read', 'payroll:manage']) => ({ id: userId, companyId, shopId: shops.A, role, permissions }) as unknown as RequestUser;
    const as = <T,>(work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    /** Everything in it is saved, or nothing. */
    const step = <T,>(work: (tx: Tx) => Promise<T>) => as(() => prisma.$transaction(work, { isolationLevel: 'Serializable', timeout: 30_000 }));
    const readRun = (id: string): Promise<BooksRun> => prisma.payrollRun.findUniqueOrThrow({ where: { id } });
    const owner = user(RoleName.OWNER);

    /** A run in review with these payslips. A and B in them are the shops. */
    async function newRun(slips: BookedSlip[], more: Partial<Prisma.PayrollRunUncheckedCreateInput> = {}) {
      const netTotal = slips.reduce((sum, { net }) => sum.plus(net), D(0));
      const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'REVIEW', netTotal, pfAdmin: 500, ...more } });
      for (const slip of slips) {
        const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E${++seq}`, name: `Person ${slip.employeeId}`, shopId: shops.A } });
        await prisma.payslip.create({
          data: {
            runId, companyId, employeeId, forYear: 2027, forMonth: 1, net: slip.net,
            shopDays: slip.shopDays.map(({ shopId, days }) => ({ shopId: shops[shopId as 'A'], days })),
            lines: { create: slip.lines.map((line) => ({ name: line.kind, type: line.type, kind: line.kind as 'BASIC', source: 'RULE' as const, amount: line.amount })) },
            statutory: {
              // Of PF and of ESI all or nothing, by the checks of the table.
              create: {
                month: parseDay('2027-01-01'), companyId, wages: 0, law: {}, pfCover: 'PF_AND_PENSION', pfEmployeeOn: 'CEILING', pfEmployerOn: 'CEILING', pfWages: 0, pensionWages: 0, insuranceWages: 0, pfEmployee: 0,
                pension: slip.company.pf, pfEmployer: 0, insurance: 0, esiWages: 0, esiEmployee: 0, esiEmployer: slip.company.esi,
              },
            },
          },
        });
      }
      return runId;
    }
    const approve = (runId: string, knowsBooks = true) => step(async (tx) => {
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'APPROVED' } });
      await books.book(tx, owner, await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }), knowsBooks);
    });
    const sendBack = (runId: string) => step(async (tx) => {
      const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } });
      const kept = await tx.payslip.findMany({ where: { runId }, select: { id: true, shopDays: true } });
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'DRAFT', ...books.sentBack(run) } });
      await books.unbook(tx, owner, run);
      // As the next review freezes them again.
      for (const { id, shopDays } of kept) await tx.payslip.update({ where: { id }, data: { shopDays: shopDays! } });
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'REVIEW' } });
    });
    const paymentsOf = async (runId: string) => {
      const slips = await prisma.payslip.findMany({ where: { runId, net: { gt: 0 } }, orderBy: { net: 'asc' } });
      return Promise.all(slips.map(({ employeeId, net }) => prisma.hrPayment.create({ data: { companyId, runId, employeeId, amount: net, changedById: userId, changedAt: new Date(), createdAt: new Date() } })));
    };
    const pay = (runId: string, payments: { id: string; employeeId: string; amount: Prisma.Decimal }[], more: Partial<Parameters<PayrollBooks['paid']>[4]> = {}) => step(async (tx) =>
      books.paid(tx, owner, await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }), payments, { how: 'UPI', paidOn: parseDay('2027-02-04'), reference: 'N1', booksAccountId: bankId, unpaidInBooks: false, ...more }));
    /** What stands on the accounts with these codes, a debit above zero. */
    async function balances(...codes: string[]) {
      const sums = await prisma.glEntry.groupBy({ by: ['accountId'], where: { companyId }, _sum: { debit: true, credit: true } });
      const ids = new Map((await prisma.glAccount.findMany({ where: { companyId }, select: { id: true, code: true } })).map(({ id, code }) => [code, id]));
      return codes.map((code) => { const sum = sums.find(({ accountId }) => accountId === ids.get(code))?._sum; return D(sum?.debit ?? 0).minus(sum?.credit ?? 0).toFixed(2); });
    }
    async function owedAt(shop: 'A' | 'B') {
      const { _sum } = await prisma.glEntry.aggregate({ where: { companyId, shopId: shops[shop], account: { code: '2171' } }, _sum: { debit: true, credit: true } });
      return D(_sum.debit ?? 0).minus(_sum.credit ?? 0).toFixed(2);
    }
    const lock = (month: string, status: 'OPEN' | 'LOCKED') => prisma.accountingPeriod.updateMany({ where: { companyId, startDate: parseDay(`${month}-01`) }, data: { status } });
    const vouchers = () => prisma.glVoucher.findMany({ where: { companyId }, orderBy: { createdAt: 'asc' }, select: { sourceEvent: true, postingDate: true, reference: true, description: true, sourceType: true } });
    return { companyId, shops, userId, bankId, owner, user, as, step, readRun, newRun, approve, sendBack, paymentsOf, pay, balances, owedAt, lock, vouchers };
  }
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => { const answer = error.getResponse?.() as { code?: string; details?: { field?: string } } | undefined; return answer?.code ?? answer?.details?.field ?? error; });

  const BOTH_SHOPS = [{ shopId: 'A', days: 10 }, { shopId: 'B', days: 21 }];
  /** 55,000 earned and 39,661 paid out, as in the specs of the lines. */
  const FIVE = [
    slipOf('asha', 9_000, [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135), booked('INCOME_TAX', 1_250), booked('DAMAGE', 5_455)], [2_250, 585]),
    slipOf('bala', 7_598, [booked('BASIC', 9_500), booked('PF', 1_140), booked('ESI', 72), booked('INCOME_TAX', 690)], [1_188, 309], BOTH_SHOPS),
    slipOf('chitra', 7_358, [booked('BASIC', 9_500), booked('PF', 1_140), booked('ESI', 72), booked('INCOME_TAX', 930)], [1_188, 309], BOTH_SHOPS),
    slipOf('devi', 15_705, [booked('BASIC', 18_000), booked('PF', 2_160), booked('ESI', 135)], [2_250, 585], [{ shopId: 'B', days: 31 }]),
    slipOf('esha', 0, [booked('BASIC', 0)]),
  ];
  const CODES = ['5201', '5225', '5226', '2171', '2172', '2173', '2176', '2177'];
  const JANUARY = ['55000.00', '7376.00', '1788.00', '-39661.00', '-13976.00', '-2202.00', '-2870.00', '-5455.00'];
  const NOTHING = CODES.map(() => '0.00');

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    port = new PayrollLedgerAdapter(new LedgerPostingService());
    books = new PayrollBooks(port);
    accounts = new BookAccountsService(prisma, new AuditService(prisma), port);
  });
  afterAll(async () => {
    if (!prisma) return;
    await prisma.hrPayment.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    for (let i = 0; i < companies.length; i += 4) await deleteTestCompanies(prisma, companies.slice(i, i + 4));
    await prisma.$disconnect();
  });

  it('the accounts are made once, also by two at the same moment', async () => {
    const own = await company({ withAccounts: false });
    const count = () => prisma.glAccount.count({ where: { companyId: own.companyId, OR: [{ code: { startsWith: '217' } }, { code: { in: ['5225', '5226', '5227'] } }] } });
    expect(await count()).toBe(0);
    await Promise.all([1, 2].map(() => prisma.$transaction((tx) => makePayrollAccounts(tx, own.companyId, own.userId))));
    expect(await count()).toBe(11);
    await prisma.$transaction((tx) => makePayrollAccounts(tx, own.companyId, own.userId));
    expect(await count()).toBe(11);
  });

  it('a run goes in, is turned round and goes in again, and one entry stands', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await own.approve(runId);
    expect(await own.balances(...CODES)).toEqual(JANUARY);
    expect(await own.readRun(runId)).toMatchObject({ bookedOn: parseDay('2027-01-31'), bookedPfAdmin: D(500), adminShopId: own.shops.A, entryNo: 0 });
    await own.sendBack(runId);
    expect(await own.balances(...CODES)).toEqual(NOTHING);
    expect(await own.readRun(runId)).toMatchObject({ bookedOn: null, bookedPfAdmin: null, adminShopId: null, entryNo: 1 });
    await own.approve(runId);
    await own.sendBack(runId);
    await own.approve(runId);
    expect(await own.balances(...CODES)).toEqual(JANUARY);
    const made = await own.vouchers();
    expect(made.map(({ sourceEvent }) => sourceEvent)).toEqual(['POST', 'REVERSE:POST', 'REPOST:1', 'REVERSE:REPOST:1', 'REPOST:2']);
    expect(new Set(made.map(({ postingDate }) => postingDate.toISOString().slice(0, 10)))).toEqual(new Set(['2027-01-31']));
    expect(made[0]).toMatchObject({ reference: 'Payroll 2027-01', description: 'Salaries for January 2027' });
    expect(JSON.stringify(made)).not.toMatch(/Person|Owner/);
  });

  it('a later rise of the admin charge does not touch the entry, and says how much stands there', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await own.approve(runId);
    await prisma.payrollRun.update({ where: { id: runId }, data: { pfAdmin: 632 } });
    expect(await own.readRun(runId)).toMatchObject({ pfAdmin: D(632), bookedPfAdmin: D(500) });
    await own.sendBack(runId);
    expect(await own.balances(...CODES)).toEqual(NOTHING);
  });

  it('payments clear what is owed at each shop, also after the shops have changed', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await own.approve(runId);
    await prisma.employee.updateMany({ where: { companyId: own.companyId }, data: { shopId: own.shops.B } });
    await prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { defaultShopId: own.shops.B } });
    const payments = await own.paymentsOf(runId);
    expect(payments).toHaveLength(4);
    await own.pay(runId, payments);
    expect(await own.balances('2171', '1121')).toEqual(['0.00', '-39661.00']);
    expect([await own.owedAt('A'), await own.owedAt('B')]).toEqual(['0.00', '0.00']);
    expect(await prisma.hrPayment.count({ where: { runId, booksAccountId: own.bankId } })).toBe(4);
    // Each is an entry with one line for the bank, so that it is found on the statement.
    expect(await prisma.glEntry.count({ where: { companyId: own.companyId, accountId: own.bankId } })).toBe(4);
    await expect(own.pay(runId, payments)).rejects.toThrow('stands in the books already');
  });

  it('a salary that is held stays owed, until it is released and paid', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    const [held, ...others] = await own.paymentsOf(runId);
    await prisma.hrPayment.update({ where: { id: held.id }, data: { state: 'HELD', reason: 'Keys not returned' } });
    await own.approve(runId);
    expect(await own.balances('2171')).toEqual(['-39661.00']);
    await own.pay(runId, others);
    // That of 7,358.
    expect(await own.balances('2171')).toEqual(['-7358.00']);
    await prisma.hrPayment.update({ where: { id: held.id }, data: { state: 'OPEN', reason: null } });
    await own.pay(runId, [held]);
    expect([await own.owedAt('A'), await own.owedAt('B')]).toEqual(['0.00', '0.00']);
  });

  it('a payment can still come back after its account was merged into another one', async () => {
    const own = await company();
    const chart = await loadChart(prisma, own.companyId);
    const { id: accountId } = await prisma.glAccount.create({ data: { companyId: own.companyId, code: '2199', name: 'Own', parentId: chart.find(({ code }) => code === '2100')!.id, rootType: 'LIABILITY' } });
    await prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { lineAccounts: { NET_SALARY: accountId } } });
    const runId = await own.newRun(FIVE);
    await own.approve(runId);
    const payments = await own.paymentsOf(runId);
    await own.pay(runId, payments);
    expect(await own.balances('2199', '2171')).toEqual(['0.00', '0.00']);
    await prisma.glAccount.update({ where: { id: accountId }, data: { isFrozen: true, isActive: false, mergedIntoId: chart.find(({ code }) => code === '2171')!.id } });
    await own.step(async (tx) => {
      const payment = await tx.hrPayment.findUniqueOrThrow({ where: { id: payments[0].id } });
      const run = await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } });
      await books.paymentUndone(tx, own.owner, run, { ...payment, how: 'UPI', paidOn: parseDay('2027-02-04') }, { as: 'CAME_BACK', undoneOn: parseDay('2027-02-09'), booksAccountId: null });
    });
    expect(await own.balances('2199', '2171', '1121')).toEqual(['0.00', '-7358.00', '-32303.00']);
  });

  it('a payment that came back is owed again from that day, and one by mistake never was', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await own.approve(runId);
    const payments = await own.paymentsOf(runId);
    await own.pay(runId, payments);
    const undo = (at: number, as: 'CAME_BACK' | 'MISTAKE') => own.step(async (tx) => {
      const payment = await tx.hrPayment.findUniqueOrThrow({ where: { id: payments[at].id } });
      await books.paymentUndone(tx, own.owner, await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }), { ...payment, how: 'UPI', paidOn: parseDay('2027-02-04') }, { as, undoneOn: parseDay('2027-02-09'), booksAccountId: null });
    });
    await undo(0, 'CAME_BACK');
    await undo(1, 'MISTAKE');
    // Those of 7,358 and 7,598.
    expect(await own.balances('2171', '1121')).toEqual(['-14956.00', '-24705.00']);
    expect((await own.vouchers()).slice(-2).map(({ postingDate }) => postingDate.toISOString().slice(0, 10))).toEqual(['2027-02-09', '2027-02-04']);
  });

  it('a payment needs an account of its kind and a day in the books, or nothing is saved', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await own.approve(runId);
    const [payment] = await own.paymentsOf(runId);
    const cash = (await prisma.glAccount.findFirstOrThrow({ where: { companyId: own.companyId, code: '1131' } })).id;
    const other = await company();
    const tries = [{ booksAccountId: null }, { booksAccountId: cash }, { how: 'CASH' }, { booksAccountId: other.bankId }] as const;
    for (const more of tries) expect([more, await refusal(own.pay(runId, [payment], more))]).toEqual([more, 'booksAccountId']);
    expect(await refusal(own.pay(runId, [payment], { paidOn: parseDay('2027-01-09') }))).toBe('date');
    await own.lock('2027-02', 'LOCKED');
    expect(await refusal(own.pay(runId, [payment]))).toBe('PERIOD_CLOSED');
    expect(await own.balances('1121')).toEqual(['0.00']);
    expect(await prisma.hrPayment.count({ where: { runId, booksAccountId: { not: null } } })).toBe(0);
  });

  it('a closed month stops the approval and the way back as a whole', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await own.lock('2027-01', 'LOCKED');
    expect(await books.points(prisma, await own.readRun(runId))).toEqual([expect.objectContaining({ code: 'PERIOD_CLOSED', link: null })]);
    expect(await refusal(own.approve(runId))).toBe('PERIOD_CLOSED');
    expect(await own.readRun(runId)).toMatchObject({ status: 'REVIEW', bookedOn: null });
    await own.lock('2027-01', 'OPEN');
    await own.approve(runId);
    await own.lock('2027-01', 'LOCKED');
    expect(await refusal(own.sendBack(runId))).toBe('PERIOD_CLOSED');
    expect(await own.readRun(runId)).toMatchObject({ status: 'APPROVED', entryNo: 0 });
  });

  it('a month that ended before the books started makes no entry, and its payments need a word that the salaries stand there', async () => {
    const own = await company({ startsOn: '2027-02-04' });
    const runId = await own.newRun(FIVE);
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'BEFORE_START' });
    await own.approve(runId);
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'NO_ENTRY', day: '2027-01-31' });
    expect(await own.vouchers()).toEqual([]);
    const [first, second] = await own.paymentsOf(runId);
    expect(await refusal(own.pay(runId, [first]))).toBe('NO_APPROVAL_ENTRY');
    await own.pay(runId, [first], { unpaidInBooks: true });
    expect(await own.balances('2171', '1121')).toEqual(['7358.00', '-7358.00']);
    // Before the start it belongs to the opening balance.
    await own.pay(runId, [second], { paidOn: parseDay('2027-02-03'), booksAccountId: null });
    expect(await own.balances('1121')).toEqual(['-7358.00']);
  });

  it('a last pay from before the books started says that it is the last working day that lies before it', async () => {
    const own = await company({ startsOn: '2027-01-16' });
    const runId = await own.newRun([slipOf('asha', 9_000, [booked('BASIC', 9_000)])], { type: 'LEAVER', lastDay: parseDay('2027-01-15'), pfAdmin: 0 });
    await own.approve(runId);
    const why = await own.pay(runId, await own.paymentsOf(runId), { paidOn: parseDay('2027-01-20') }).then(() => 'done', (error: HttpException) => (error.getResponse() as { message: string }).message);
    expect(why).toMatch(/^The books do not have this run, because the last working day was before they started\./);
  });

  it('without books nothing is asked and nothing is written', async () => {
    const own = await company({ isActive: false });
    const runId = await own.newRun(FIVE);
    await own.approve(runId, false);
    await own.pay(runId, await own.paymentsOf(runId), { booksAccountId: null });
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'NOT_IN_USE', mustKnow: null });
    expect(await own.vouchers()).toEqual([]);
    expect(await accounts.get(own.owner)).toMatchObject({ inUse: false, rows: [] });
  });

  it('a run without any amount is approved without an entry', async () => {
    const own = await company();
    const runId = await own.newRun([slipOf('esha', 0, [booked('BASIC', 0)])], { pfAdmin: 0 });
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'NOTHING' });
    await own.approve(runId);
    await own.sendBack(runId);
    expect(await own.readRun(runId)).toMatchObject({ bookedOn: null, entryNo: 0 });
    expect(await own.vouchers()).toEqual([]);
  });

  it('whoever approves has to know whose pay can be read, and the entry of the run of the Owner holds no word of it', async () => {
    const own = await company();
    const runId = await own.newRun([FIVE[0]], { ownerOnly: true, pfAdmin: 0 });
    const run = await own.readRun(runId);
    expect((await books.ofRun(prisma, run, true)).mustKnow).toMatch(/^This entry is the pay of one person\./);
    expect((await books.ofRun(prisma, run, false)).mustKnow).toBeNull();
    expect(await refusal(own.approve(runId, false))).toBe('BOOKS_SHOW_PAY');
    expect(await own.vouchers()).toEqual([]);
    await own.approve(runId);
    expect(await own.balances('5201', '2171')).toEqual(['18000.00', '-9000.00']);
    await own.pay(runId, await own.paymentsOf(runId));
    expect(JSON.stringify(await own.vouchers())).not.toMatch(/Person|Owner|\bE\d/);
    expect(await prisma.glEntry.count({ where: { companyId: own.companyId, OR: [{ remarks: { not: null } }, { partyId: { not: null } }] } })).toBe(0);
  });

  it('whoever approves hidden pay in a run without an entry has to know that its payments get one', async () => {
    const own = await company({ startsOn: '2027-02-04' });
    const runId = await own.newRun([FIVE[0]], { ownerOnly: true, pfAdmin: 0 });
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'BEFORE_START', mustKnow: expect.stringMatching(/^This run makes no entry/) });
    expect(await refusal(own.approve(runId, false))).toBe('BOOKS_SHOW_PAY');
    await own.approve(runId);
    expect(await own.vouchers()).toEqual([]);
    // Nobody's pay is hidden in this one.
    const other = await own.newRun(FIVE, { periodMonth: 12, periodYear: 2026 });
    expect(await books.ofRun(prisma, await own.readRun(other), true)).toMatchObject({ state: 'BEFORE_START', mustKnow: null });
    expect(await refusal(own.approve(other, false))).toBe('done');
  });

  it('a run that was approved before the books can be approved again only until somebody is paid', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    await prisma.payrollRun.update({ where: { id: runId }, data: { status: 'APPROVED' } });
    const [first, second] = await own.paymentsOf(runId);
    const why = () => own.pay(runId, [second]).then(() => 'done', (error: HttpException) => (error.getResponse() as { message: string }).message);
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'NO_ENTRY', mayApproveAgain: true });
    expect(await why()).toMatch(/the Owner can send the run back and approve it again\.$/);
    await prisma.hrPayment.update({ where: { id: first.id }, data: { state: 'PAID', how: 'CASH', paidOn: parseDay('2027-01-09') } });
    expect(await books.ofRun(prisma, await own.readRun(runId), true)).toMatchObject({ state: 'NO_ENTRY', mayApproveAgain: false });
    expect(await why()).toMatch(/ask your accountant to enter them first\.$/);
  });

  it('a run of the payroll of before writes nothing', async () => {
    const own = await company();
    const office = new HrOffice({ isEnabled: async () => false } as never);
    const payroll = new PayrollService(prisma, new AuditService(prisma), office, books);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: `E${++seq}`, name: 'Old', shopId: own.shops.A } });
    const { id: componentId } = await prisma.salaryComponent.create({ data: { companyId: own.companyId, code: 'BASIC', name: 'Basic pay' } });
    const { id: runId } = await prisma.payrollRun.create({ data: { companyId: own.companyId, periodYear: 2027, periodMonth: 1, method: 'SIMPLE', status: 'REVIEW', grossTotal: 9_000, netTotal: 9_000, reviewedAt: new Date() } });
    await prisma.payslip.create({ data: { runId, companyId: own.companyId, employeeId, forYear: 2027, forMonth: 1, gross: 9_000, net: 9_000, lines: { create: [{ componentId, name: 'Basic pay', type: 'EARNING', amount: 9_000 }] } } });
    // Its payslip was written by hand, and there is no pay that it comes from.
    await own.as(() => payroll.approve(own.owner, runId, { expectedNetTotal: '9000.00', knowsOutOfDate: true }));
    expect(await own.readRun(runId)).toMatchObject({ status: 'APPROVED', bookedOn: null, adminShopId: null });
    await own.as(() => payroll.returnToDraft(own.owner, runId, { reason: 'Once more' }));
    expect(await own.readRun(runId)).toMatchObject({ status: 'DRAFT', entryNo: 0 });
    expect(await own.vouchers()).toEqual([]);
  });

  it('an advance that was entered by mistake, and then not, stands in the books each time as it is', async () => {
    const own = await company();
    const id = randomUUID();
    const give = () => own.step((tx) => books.owedMoved(tx, own.owner, own.companyId, {
      id, out: true, day: parseDay('2027-01-20'), shopId: own.shops.A, how: null, reference: null, text: 'Advance to staff', booksAccountId: own.bankId, amounts: [{ line: 'ADVANCES', partId: null, shopId: own.shops.A, amount: D(6_000) }],
    }));
    const undo = () => own.step((tx) => books.owedUndone(tx, own.owner, { companyId: own.companyId, id, day: parseDay('2027-01-20') }));
    const seen: string[] = [];
    for (const step of [give, undo, give, undo]) { await step(); seen.push(...(await own.balances('1142'))); }
    expect(seen).toEqual(['6000.00', '0.00', '6000.00', '0.00']);
  });

  it('the last pay of somebody who changed shop clears what is owed at each shop, over both payslips', async () => {
    const own = await company();
    const { companyId, shops } = own;
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E${++seq}`, name: 'Person asha', shopId: shops.B } });
    const { id: runId } = await prisma.payrollRun.create({ data: { companyId, type: 'LEAVER', lastDay: parseDay('2027-02-15'), periodYear: 2027, periodMonth: 2, method: 'FULL', status: 'REVIEW', netTotal: 17_000, pfAdmin: 0 } });
    const slips = [
      { forMonth: 1, net: 9_000, shopId: shops.A, days: 31, lines: [['BASIC', 9_000]] },
      { forMonth: 2, net: 8_000, shopId: shops.B, days: 15, lines: [['BASIC', 5_000], ['GRATUITY', 3_000]] },
    ] as const;
    for (const { forMonth, net, shopId, days, lines } of slips) {
      await prisma.payslip.create({
        data: { runId, companyId, employeeId, forYear: 2027, forMonth, net, shopDays: [{ shopId, days }], lines: { create: lines.map(([kind, amount]) => ({ name: kind, type: 'EARNING' as const, kind, source: 'RULE' as const, amount })) } },
      });
    }
    await own.approve(runId);
    expect(await own.readRun(runId)).toMatchObject({ bookedOn: parseDay('2027-02-15') });
    expect([await own.balances('5201', '2171'), await own.owedAt('A'), await own.owedAt('B')]).toEqual([['17000.00', '-17000.00'], '-9000.00', '-8000.00']);
    const payment = await prisma.hrPayment.create({ data: { companyId, runId, employeeId, amount: 17_000, changedById: own.userId, changedAt: new Date(), createdAt: new Date() } });
    await own.pay(runId, [payment], { paidOn: parseDay('2027-02-17') });
    expect([await own.balances('2171', '1121'), await own.owedAt('A'), await own.owedAt('B')]).toEqual([['0.00', '-17000.00'], '0.00', '0.00']);
    expect((await own.vouchers())[0]).toMatchObject({ reference: 'Payroll 2027-02', description: 'Salaries for February 2027' });
    // The money first, or the run cannot go back.
    await own.step(async (tx) => books.paymentUndone(tx, own.owner, await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }), { ...payment, how: 'UPI', paidOn: parseDay('2027-02-17'), booksAccountId: own.bankId }, { as: 'MISTAKE', undoneOn: parseDay('2027-02-17'), booksAccountId: null }));
    await own.sendBack(runId);
    expect(await own.balances('5201', '2171', '1121')).toEqual(['0.00', '0.00', '0.00']);
  });

  it('a last pay that is approved while its account is changed stands where its payment will look for it', async () => {
    const office = new HrOffice({ isEnabled: async (_: string, feature: string) => feature !== 'hr-leave' } as never);
    const payroll = new PayrollService(prisma, new AuditService(prisma), office, books);
    const lastDay = parseDay('2027-01-15');
    const reviewedAt = new Date();
    for (const isChangeFirst of [true, false]) {
      const own = await company();
      const { companyId, shops } = own;
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E${++seq}`, name: 'Person asha', shopId: shops.A, joiningDate: parseDay('2024-03-04'), exitDate: lastDay, status: 'EXITED' } });
      const { id: runId } = await prisma.payrollRun.create({
        data: { companyId, type: 'LEAVER', lastDay, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'REVIEW', reviewedAt, netTotal: 9_000, pfAdmin: 0, people: { create: { companyId, employeeId } } },
      });
      await prisma.payslip.create({
        data: {
          runId, companyId, employeeId, forYear: 2027, forMonth: 1, gross: 9_000, net: 9_000, shopDays: [{ shopId: shops.A, days: 15 }],
          lines: { create: [{ name: 'Basic pay', type: 'EARNING', kind: 'BASIC', source: 'RULE', amount: 9_000 }] },
        },
      });
      const { id: accountId } = await prisma.glAccount.create({
        data: { companyId, code: '2199', name: 'Own', parentId: (await loadChart(prisma, companyId)).find(({ code }) => code === '2100')!.id, rootType: 'LIABILITY' },
      });
      const { version } = await own.as(() => accounts.get(own.owner));
      const change = () => refusal(own.as(() => accounts.set(own.owner, 'NET_SALARY', { accountId, version })));
      const approve = () => refusal(own.as(() => payroll.approve(own.owner, runId, { expectedNetTotal: '9000.00', reviewedAt: reviewedAt.toISOString(), knowsBooks: true, knowsOutOfDate: true })));
      const [changed, approved] = isChangeFirst ? await Promise.all([change(), approve()]) : await Promise.all([approve(), change()]).then(([a, b]) => [b, a]);
      expect(approved).toBe('done');
      // Whoever came first: the change holds for the entry, or it is refused because the entry stands.
      expect(['done', 'ACCOUNT_IN_USE']).toContain(changed);
      expect([changed, ...(await own.balances('2199', '2171'))]).toEqual(changed === 'done' ? [changed, '-9000.00', '0.00'] : [changed, '0.00', '-9000.00']);
      await own.pay(runId, await prisma.hrPayment.findMany({ where: { runId } }));
      expect(await own.balances('2199', '2171', '1121')).toEqual(['0.00', '0.00', '-9000.00']);
    }
  });

  it('an advance without an entry is taken back whatever month it was in', async () => {
    const without = await company({ isActive: false });
    const undo = (own: Awaited<ReturnType<typeof company>>, day: string) => refusal(own.step((tx) => books.owedUndone(tx, own.owner, { companyId: own.companyId, id: randomUUID(), day: parseDay(day) })));
    expect(await undo(without, '2020-01-20')).toBe('done');
    const own = await company();
    await own.lock('2026-12', 'LOCKED');
    expect(await undo(own, '2026-12-05')).toBe('done');
    expect(await own.vouchers()).toEqual([]);
  });

  describe('the accounts of the rows', () => {
    const rowOf = (list: Awaited<ReturnType<BookAccountsService['get']>>, row: string) => list.rows.find((one) => one.row === row)!;

    it('are chosen by HR, and those of what is owed after the start only by the Owner', async () => {
      const own = await company();
      const hr = own.user(RoleName.STAFF);
      const before = await own.as(() => accounts.get(hr));
      expect([rowOf(before, 'SALARIES').mayChange, rowOf(before, 'PF').mayChange]).toEqual([true, false]);
      const misc = before.choices.COST.find(({ name }) => name.startsWith('5223'))!.id;
      const after = await own.as(() => accounts.set(hr, 'GRATUITY', { accountId: misc, version: before.version }));
      expect(rowOf(after, 'GRATUITY')).toMatchObject({ account: { id: misc }, isStart: false });
      expect(await refusal(own.as(() => accounts.set(hr, 'GRATUITY', { accountId: null, version: before.version })))).toBe('CHANGED_MEANWHILE');
      expect(await refusal(own.as(() => accounts.set(hr, 'PF', { accountId: null, version: after.version })))).toBe('OWNER_ONLY');
      expect(await refusal(own.as(() => accounts.set(hr, 'SALARIES', { accountId: own.bankId, version: after.version })))).toBe('accountId');
      const line = await prisma.hrHistory.findFirstOrThrow({ where: { companyId: own.companyId, action: 'PAY_ACCOUNT_SET' } });
      expect(line.changes).toEqual([{ field: 'line', to: 'Gratuity' }, { field: 'account', from: '5201 Salaries and Wages', to: '5223 Miscellaneous Expenses' }]);
    });

    it('of what is owed are for the Owner also after the start was taken back, once anything stands on them, with the same sentence', async () => {
      const own = await company();
      const hr = own.user(RoleName.STAFF);
      const start = (firstMonth: Date | null) => prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { firstMonth } });
      const answer = async () => {
        const { version, rows } = await own.as(() => accounts.get(hr));
        const sentence = await own.as(() => accounts.set(hr, 'PF', { accountId: null, version })).then(() => 'done', (error: HttpException) => (error.getResponse() as { message: string }).message);
        return [rowOf({ rows } as never, 'PF').mayChange, sentence];
      };
      const started = await answer();
      await start(null);
      expect(await answer()).toEqual([true, 'done']);
      await own.approve(await own.newRun([FIVE[0]], { ownerOnly: true, pfAdmin: 0 }));
      expect(await answer()).toEqual(started);
      expect(started[0]).toBe(false);
    });

    it('of what is owed stay while an entry stands on them', async () => {
      const own = await company();
      const chart = await loadChart(prisma, own.companyId);
      const { id: accountId } = await prisma.glAccount.create({ data: { companyId: own.companyId, code: '2199', name: 'Own', parentId: chart.find(({ code }) => code === '2100')!.id, rootType: 'LIABILITY' } });
      const set = async () => refusal(own.as(async () => accounts.set(own.owner, 'NET_SALARY', { accountId, version: (await accounts.get(own.owner)).version })));
      const runId = await own.newRun(FIVE);
      await own.approve(runId);
      expect(await set()).toBe('ACCOUNT_IN_USE');
      await own.sendBack(runId);
      expect(await set()).toBe('done');
      await own.approve(runId);
      expect(await own.balances('2171', '2199')).toEqual(['0.00', '-39661.00']);
    });
  });

  it('the database keeps the entry and its admin charge together, and only on a run that is approved', async () => {
    const own = await company();
    const runId = await own.newRun(FIVE);
    const update = (data: Prisma.PayrollRunUncheckedUpdateInput) => prisma.payrollRun.update({ where: { id: runId }, data }).then(() => 'written', (error: Error) => /payroll_runs_booked\w*/.exec(`${error.message} ${JSON.stringify(error)}`)?.[0] ?? error);
    const bookedOn = parseDay('2027-01-31');
    expect(await update({ bookedOn, bookedPfAdmin: 500 })).toBe('payroll_runs_booked_check');
    expect(await update({ status: 'APPROVED', bookedOn })).toBe('payroll_runs_booked_admin_check');
    expect(await update({ status: 'APPROVED', bookedPfAdmin: 500 })).toBe('payroll_runs_booked_admin_check');
    expect(await update({ status: 'APPROVED', bookedOn, bookedPfAdmin: 500 })).toBe('written');
  });
});

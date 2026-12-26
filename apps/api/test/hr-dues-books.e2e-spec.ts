import { randomUUID } from 'node:crypto';
import type { HttpException } from '@nestjs/common';
import { BillingCycle, Prisma, RoleName, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import type { RequestUser } from '../src/common/types/request-user';
import { loadChart, makePayrollAccounts } from '../src/modules/accounting/chart/payroll-accounts';
import { ChartOfAccountsService } from '../src/modules/accounting/chart/chart-of-accounts.service';
import { INDIA_STANDARD_CHART } from '../src/modules/accounting/chart/templates/india-standard';
import { LedgerPostingService } from '../src/modules/accounting/ledger/ledger-posting.service';
import { PayrollLedgerAdapter } from '../src/modules/accounting/posting/payroll-ledger.adapter';
import { AuditService } from '../src/modules/audit/audit.service';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { DueBooks } from '../src/modules/payroll/dues/due-books';
import { DuesService } from '../src/modules/payroll/dues/dues.service';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const D = (amount: Prisma.Decimal.Value) => new Prisma.Decimal(amount);

/** What is paid for a due, in the ledger of a company (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('paid dues in the books (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  const PF = 'PF-2027-01';
  let prisma: PrismaService;
  let books: PayrollBooks;
  let dues: DuesService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  /** A company whose books start on this day, with an approved run of January: two people of 18,000 in PF and ESI, one in each shop. */
  async function company({ startsOn = '2026-10-01', isOwners = false } = {}) {
    const n = ++seq;
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `DB${tag}${n}`, companyName: `Dues in books ${tag} ${n}` } });
    companies.push(companyId);
    const shop = async (name: string) => (await prisma.shop.create({ data: { companyId, shopNumber: `DB-${tag}-${n}-${name}`, shopName: name, address: 'n/a', contactPerson: 'n/a', mobile: '0000000000', email: `db-${tag.toLowerCase()}-${n}-${name}@e2e.local` } })).id;
    const shops = { A: await shop('A'), B: await shop('B') };
    const { id: roleId } = await prisma.role.findFirstOrThrow({ where: { name: RoleName.OWNER } });
    const { id: userId } = await prisma.user.create({ data: { name: 'Suganya', email: `db-${tag.toLowerCase()}-u${n}@e2e.local`, passwordHash: 'x', roleId } });
    await prisma.accountingSettings.create({ data: { companyId, status: 'ACTIVE', chartTemplate: 'INDIA_STANDARD', booksStartDate: parseDay(startsOn) } });
    await prisma.$transaction((tx) => new ChartOfAccountsService(prisma, new AuditService(prisma)).seedFromTemplate(tx, companyId, INDIA_STANDARD_CHART, userId));
    await prisma.$transaction((tx) => makePayrollAccounts(tx, companyId, userId));
    const chart = await loadChart(prisma, companyId);
    const bankId = (await prisma.glAccount.create({ data: { companyId, code: '1121', name: 'Bank', parentId: chart.find(({ code }) => code === '1120')!.id, rootType: 'ASSET', accountType: 'BANK' } })).id;
    const { id: fiscalYearId } = await prisma.fiscalYear.create({ data: { companyId, label: '2026-27', startDate: parseDay('2026-04-01'), endDate: parseDay('2027-03-31') } });
    await prisma.accountingPeriod.createMany({
      data: Array.from({ length: 12 }, (_, i) => ({ companyId, fiscalYearId, periodNumber: i + 1, name: `P${i + 1}`, startDate: new Date(Date.UTC(2026, 3 + i, 1)), endDate: new Date(Date.UTC(2026, 4 + i, 0)) })),
    });
    const since = parseDay('2026-10-01');
    await prisma.hrPayroll.create({
      data: { companyId, firstMonth: parseDay('2027-01-01'), defaultShopId: shops.A, pfRegistered: true, pfCode: 'PF1', pfSince: since, esiRegistered: true, esiCode: 'E1', esiSince: since, version: 1, changedById: userId, changedAt: new Date() },
    });
    const as = <T,>(work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    const userOf = (role: RoleName) => ({ id: userId, companyId, role, isHr: role !== RoleName.OWNER, permissions: ['payroll:read', 'payroll:manage'] }) as unknown as RequestUser;
    const [owner, hr] = [userOf(RoleName.OWNER), userOf(RoleName.SALES)];

    const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'REVIEW', netTotal: 31_410, pfAdmin: 500, ownerOnly: isOwners } });
    for (const shopId of [shops.A, shops.B]) {
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E${++seq}`, name: `Person ${seq}`, shopId, joiningDate: parseDay('2026-01-01') } });
      await prisma.payslip.create({
        data: {
          runId, companyId, employeeId, forYear: 2027, forMonth: 1, gross: 18_000, net: 15_705, shopDays: [{ shopId, days: 31 }],
          lines: { create: [
            { name: 'Basic', type: 'EARNING', kind: 'BASIC', source: 'PAY', amount: 18_000, wageGroup: 'FULL' }, { name: 'PF', type: 'DEDUCTION', kind: 'PF', source: 'RULE', amount: 2_160 }, { name: 'ESI', type: 'DEDUCTION', kind: 'ESI', source: 'RULE', amount: 135 },
          ] },
          statutory: { create: {
            companyId, month: parseDay('2027-01-01'), wages: 18_000, law: {}, pfCover: 'PF_AND_PENSION', pfEmployeeOn: 'CEILING', pfEmployerOn: 'CEILING', pfWages: 18_000, pensionWages: 18_000, insuranceWages: 18_000,
            pfEmployee: 2_160, pension: 1_499, pfEmployer: 661, insurance: 90, esiWages: 18_000, esiEmployee: 135, esiEmployer: 585,
          } },
        },
      });
    }
    await as(() => prisma.$transaction(async (tx) => {
      await tx.payrollRun.update({ where: { id: runId }, data: { status: 'APPROVED' } });
      await books.book(tx, owner, await tx.payrollRun.findUniqueOrThrow({ where: { id: runId } }), true);
    }, { isolationLevel: 'Serializable', timeout: 30_000 }));

    /** What stands on the accounts with these codes, a debit above zero. */
    async function balances(codes: string[], shop?: 'A' | 'B') {
      const sums = await Promise.all(codes.map((code) => prisma.glEntry.aggregate({ where: { companyId, account: { code }, ...(shop && { shopId: shops[shop] }) }, _sum: { debit: true, credit: true } })));
      return sums.map(({ _sum }) => D(_sum.debit ?? 0).minus(_sum.credit ?? 0).toFixed(2));
    }
    const pay = (more: object = {}, { user = hr, id = PF }: { user?: RequestUser; id?: string } = {}) => {
      jest.setSystemTime(Date.now() + 1000);
      return as(() => dues.pay(user, id, { paidOn: '2027-02-10', amount: '9320', challan: `CH-${++seq}`, booksAccountId: bankId, key: randomUUID(), ...more }));
    };
    const dueOf = async (user: RequestUser, id = PF) => (await as(() => dues.list(user))).find((due) => due.id === id)!;
    const takeBack = (paymentId: string) => {
      jest.setSystemTime(Date.now() + 1000);
      return as(() => dues.takeBack(hr, PF, paymentId, 'Wrong month'));
    };
    /** The totals are what the lines of an entry add up to. */
    const entries = async () => {
      const found = await prisma.glVoucher.findMany({
        where: { companyId, sourceType: 'PAYROLL_DUES' }, orderBy: { seq: 'asc' },
        select: { sourceEvent: true, postingDate: true, reference: true, description: true, entries: { select: { debit: true, credit: true } } },
      });
      return found.map(({ entries: lines, ...entry }) => ({ ...entry, totalDebit: Prisma.Decimal.sum(...lines.map(({ debit }) => debit)), totalCredit: Prisma.Decimal.sum(...lines.map(({ credit }) => credit)) }));
    };
    return { companyId, shops, runId, bankId, owner, hr, as, balances, pay, dueOf, takeBack, entries };
  }
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => { const answer = error.getResponse?.() as { code?: string; details?: { field?: string } } | undefined; return answer?.details?.field ?? answer?.code ?? error; });

  beforeAll(async () => {
    jest.useFakeTimers({ now: new Date('2027-02-12T06:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'queueMicrotask', 'hrtime'] });
    prisma = new PrismaService();
    await prisma.$connect();
    const port = new PayrollLedgerAdapter(new LedgerPostingService());
    books = new PayrollBooks(port);
    dues = new DuesService(prisma, new DueBooks(books, port));
  });
  afterAll(async () => {
    jest.useRealTimers();
    if (!prisma) return;
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('PF that is paid clears what the run owes at each shop, with interest and fee as a cost, and the challan as the reference', async () => {
    const own = await company();
    // Twice 4,410, and 500 for the admin charge.
    expect(await own.balances(['2172', '2173'])).toEqual(['-9320.00', '-1440.00']);
    const due = await own.pay({ interest: '12', fee: '30', challan: 'CH-A' });
    expect(due).toMatchObject({ state: 'PAID', books: { notThere: false, mustKnow: null }, payments: [{ amount: '9320.00', account: '1121 Bank' }] });
    expect(await own.balances(['2172', '2173', '5224', '1121'])).toEqual(['0.00', '-1440.00', '42.00', '-9362.00']);
    expect([await own.balances(['2172'], 'A'), await own.balances(['2172'], 'B')]).toEqual([['0.00'], ['0.00']]);
    expect(await own.entries()).toEqual([{ sourceEvent: 'POST', postingDate: parseDay('2027-02-10'), reference: 'CH-A', description: 'PF for January 2027', totalDebit: D(9_362), totalCredit: D(9_362) }]);
    // Twice 720 for ESI, in two challans.
    for (const amount of ['500', '940']) await own.pay({ amount }, { id: 'ESI-2027-01' });
    expect([await own.balances(['2173'], 'A'), await own.balances(['2173'], 'B')]).toEqual([['0.00'], ['0.00']]);
  });

  it('a payment that is taken back turns its entry round on its own day, and the same request again makes no second one', async () => {
    const own = await company();
    const sent = { key: randomUUID(), challan: 'CH-B' };
    await own.pay(sent);
    const { payments } = await own.pay(sent);
    expect(await own.entries()).toHaveLength(1);
    await own.takeBack(payments![0].id);
    expect(await own.balances(['2172', '1121'])).toEqual(['-9320.00', '0.00']);
    expect((await own.entries()).map(({ sourceEvent, postingDate }) => [sourceEvent, postingDate])).toEqual([['POST', parseDay('2027-02-10')], ['REVERSE:POST', parseDay('2027-02-10')]]);
    // Entered again, all of it is open again.
    await own.pay();
    expect(await own.balances(['2172', '1121'])).toEqual(['0.00', '-9320.00']);
  });

  it('what the entry of the run has too little of the admin charge goes in with the payment, and out with it', async () => {
    const own = await company();
    // As if the run had been booked with 380 of the 500.
    await prisma.payrollRun.update({ where: { id: own.runId }, data: { bookedPfAdmin: 380 } });
    const before = await own.balances(['5225', '2172']);
    const { payments } = await own.pay();
    const cost = (more: number) => D(before[0]).plus(more).toFixed(2);
    // The ledger itself has 500, so the 120 stay here. In the entry they are a cost, and no part of what is cleared.
    expect(await own.balances(['5225', '2172', '1121'])).toEqual([cost(120), '-120.00', '-9320.00']);
    await own.takeBack(payments![0].id);
    expect(await own.balances(['5225', '2172'])).toEqual(before);
  });

  it('is refused as a whole when the books refuse it', async () => {
    const own = await company();
    expect(await refusal(own.pay({ booksAccountId: undefined }))).toBe('booksAccountId');
    expect(await refusal(own.pay({ booksAccountId: randomUUID() }))).toBe('booksAccountId');
    await prisma.accountingPeriod.updateMany({ where: { companyId: own.companyId, startDate: parseDay('2027-02-01') }, data: { status: 'LOCKED' } });
    expect(await refusal(own.pay())).toBe('PERIOD_CLOSED');
    expect([await own.entries(), (await own.dueOf(own.hr)).payments]).toEqual([[], []]);
  });

  it('for a run from before the books somebody has to say that the amount stands there, and a payment from before makes no entry', async () => {
    const own = await company({ startsOn: '2027-02-05' });
    expect((await own.dueOf(own.hr)).books).toEqual({ notThere: true, mustKnow: null });
    expect(await own.pay({ paidOn: '2027-02-03', amount: '4000', booksAccountId: undefined })).toMatchObject({ payments: [{ account: null }] });
    expect(await refusal(own.pay({ amount: '5320' }))).toBe('NO_APPROVAL_ENTRY');
    await own.pay({ amount: '5320', unpaidInBooks: true });
    // What was entered by hand is not in this test, so the payment stands alone.
    expect(await own.balances(['2172', '5225', '1121'])).toEqual(['5320.00', '0.00', '-5320.00']);
  });

  it('a run that stands in the books is not paid before they start', async () => {
    const own = await company({ startsOn: '2027-01-20' });
    expect(await refusal(own.pay({ paidOn: '2027-01-19' }))).toBe('paidOn');
  });

  it('a payment that others do not see goes into the books only once the Owner knows that they show it', async () => {
    const own = await company({ isOwners: true });
    expect((await own.dueOf(own.owner)).books).toMatchObject({ mustKnow: expect.stringMatching(/^Everybody who can open the books sees this payment/) });
    expect(await own.dueOf(own.hr)).toBeUndefined();
    expect(await refusal(own.pay({}, { user: own.owner }))).toBe('BOOKS_SHOW_PAY');
    expect(await own.entries()).toEqual([]);
    await own.pay({ knowsBooks: true }, { user: own.owner });
    expect(await own.balances(['2172'])).toEqual(['0.00']);
    expect(JSON.stringify(await own.entries())).not.toMatch(/Person|Owner/);
  });
});

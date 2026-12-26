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
import { BookAccountsService } from '../src/modules/payroll/books/book-accounts.service';
import { PayrollBooks } from '../src/modules/payroll/books/payroll-books.service';
import { DueBooks } from '../src/modules/payroll/dues/due-books';
import { isInPaidDue } from '../src/modules/payroll/dues/due-stands';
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
  let accounts: BookAccountsService;
  let dues: DuesService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  /** A company whose books start on this day, with an approved run of January: two people of 18,000 in PF and ESI, one in each shop. */
  async function company({ startsOn = '2026-10-01', isOwners = false, admin = 500, withRun = true } = {}) {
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
    const otherId = (await prisma.glAccount.create({ data: { companyId, code: '2199', name: 'Own PF', parentId: chart.find(({ code }) => code === '2100')!.id, rootType: 'LIABILITY' } })).id;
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

    const { id: runId } = withRun ? await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'REVIEW', netTotal: 31_410, pfAdmin: admin, ownerOnly: isOwners } }) : { id: '' };
    for (const shopId of withRun ? [shops.A, shops.B] : []) {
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
    const step = (work: (tx: Prisma.TransactionClient) => Promise<unknown>) => as(() => prisma.$transaction(work, { isolationLevel: 'Serializable', timeout: 30_000 }));
    const approve = (id: string) => step(async (tx) => {
      await tx.payrollRun.update({ where: { id }, data: { status: 'APPROVED' } });
      await books.book(tx, owner, await tx.payrollRun.findUniqueOrThrow({ where: { id } }), true);
    });
    if (withRun) await approve(runId);
    /** Sent back. Its payslips keep their shops, as the next review freezes them. */
    const sendBack = (id: string) => step(async (tx) => {
      const run = await tx.payrollRun.findUniqueOrThrow({ where: { id } });
      const kept = await tx.payslip.findMany({ where: { runId: id }, select: { id: true, shopDays: true } });
      await tx.payrollRun.update({ where: { id }, data: { status: 'DRAFT', ...books.sentBack(run) } });
      await books.unbook(tx, owner, run);
      for (const slip of kept) await tx.payslip.update({ where: { id: slip.id }, data: { shopDays: slip.shopDays! } });
    });
    /** Sent back, and approved with the same pay and this admin charge. */
    const approveAgain = async (pfAdmin: number, id = runId) => {
      await sendBack(id);
      await prisma.payrollRun.update({ where: { id }, data: { pfAdmin } });
      await approve(id);
    };
    /**
     * An approved run with one person, whose PF is only the share taken from the pay: `rows` are months with their wages and that share. The
     * company pays nothing on top but the admin charge.
     */
    const runOf = async (month: string, rows: { month: string; wages: number; share: number }[], { pfAdmin = 0, ownerOnly = false, shop: at = 'A' as 'A' | 'B' } = {}) => {
      const [periodYear, periodMonth, share] = [Number(month.slice(0, 4)), Number(month.slice(5)), rows.reduce((sum, row) => sum + row.share, 0)];
      const { id } = await prisma.payrollRun.create({ data: { companyId, periodYear, periodMonth, method: 'FULL', status: 'REVIEW', netTotal: 100_000 - share, pfAdmin, ownerOnly } });
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E${++seq}`, name: `Person ${seq}`, shopId: shops[at], joiningDate: parseDay('2026-01-01') } });
      await prisma.payslip.create({
        data: {
          runId: id, companyId, employeeId, forYear: periodYear, forMonth: periodMonth, gross: 100_000, net: 100_000 - share, shopDays: [{ shopId: shops[at], days: 30 }],
          lines: { create: [{ name: 'Basic', type: 'EARNING', kind: 'BASIC', source: 'PAY', amount: 100_000, wageGroup: 'FULL' }, { name: 'PF', type: 'DEDUCTION', kind: 'PF', source: 'RULE', amount: share }] },
          statutory: { create: rows.map((row) => ({
            companyId, month: parseDay(`${row.month}-01`), wages: row.wages, law: {}, pfCover: 'PF_AND_PENSION' as const, pfEmployeeOn: 'FULL_PAY' as const, pfEmployerOn: 'FULL_PAY' as const,
            pfWages: row.wages, pensionWages: 0, insuranceWages: 0, pfEmployee: row.share, pension: 0, pfEmployer: 0, insurance: 0,
          })) },
        },
      });
      await approve(id);
      return id;
    };
    /** The run of February takes 1,000 of PF that was missed in January, all of it at shop B. */
    const missedInFebruary = async () => {
      const { id } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 2, method: 'FULL', status: 'REVIEW', netTotal: 17_500, pfAdmin: 0 } });
      const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E${++seq}`, name: `Person ${seq}`, shopId: shops.B, joiningDate: parseDay('2026-01-01') } });
      await prisma.payslip.create({
        data: {
          runId: id, companyId, employeeId, forYear: 2027, forMonth: 2, gross: 18_000, net: 17_500, shopDays: [{ shopId: shops.B, days: 28 }],
          lines: { create: [
            { name: 'Basic', type: 'EARNING', kind: 'BASIC', source: 'PAY', amount: 18_000, wageGroup: 'FULL' },
            { name: 'PF of January 2027', type: 'DEDUCTION', kind: 'PF_MISSED', source: 'RULE', amount: 500, detail: { of: 'PF_MISSED', month: '2027-01', wages: '4166.00', employee: '500.00', pension: '347.00', employer: '132.00', insurance: '21.00', paidBy: 'EMPLOYEE', consent: 'N1' } },
          ] },
          statutory: { create: { companyId, month: parseDay('2027-02-01'), wages: 0, law: {} } },
        },
      });
      await approve(id);
    };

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
    const takeBack = (paymentId: string, user = hr) => {
      jest.setSystemTime(Date.now() + 1000);
      return as(() => dues.takeBack(user, PF, paymentId, 'Wrong month'));
    };
    /** The totals are what the lines of an entry add up to. */
    const entries = async (sourceType = 'PAYROLL_DUES') => {
      const found = await prisma.glVoucher.findMany({
        where: { companyId, sourceType }, orderBy: { seq: 'asc' },
        select: { sourceEvent: true, postingDate: true, reference: true, description: true, entries: { select: { debit: true, credit: true } } },
      });
      return found.map(({ entries: lines, ...entry }) => ({ ...entry, totalDebit: Prisma.Decimal.sum(...lines.map(({ debit }) => debit)), totalCredit: Prisma.Decimal.sum(...lines.map(({ credit }) => credit)) }));
    };
    return { companyId, shops, runId, bankId, otherId, owner, hr, as, approve, sendBack, approveAgain, runOf, missedInFebruary, balances, pay, dueOf, takeBack, entries };
  }
  const refusal = (work: Promise<unknown>) => work.then(() => 'done', (error: HttpException) => { const answer = error.getResponse?.() as { code?: string; details?: { field?: string } } | undefined; return answer?.details?.field ?? answer?.code ?? error; });

  beforeAll(async () => {
    jest.useFakeTimers({ now: new Date('2027-02-12T06:00:00Z'), doNotFake: ['nextTick', 'setImmediate', 'setTimeout', 'clearTimeout', 'setInterval', 'clearInterval', 'performance', 'queueMicrotask', 'hrtime'] });
    prisma = new PrismaService();
    await prisma.$connect();
    const port = new PayrollLedgerAdapter(new LedgerPostingService());
    books = new PayrollBooks(port);
    accounts = new BookAccountsService(prisma, new AuditService(prisma), port);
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
    expect(due).toMatchObject({ state: 'PAID', books: { notThere: false, notBooked: '0.00', noPay: '0.00', mustKnow: null }, payments: [{ amount: '9320.00', account: '1121 Bank', newerFirst: false, staysOpen: null }] });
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
    expect((await own.dueOf(own.hr)).books).toEqual({ notThere: true, notBooked: '9320.00', noPay: '0.00', mustKnow: null });
    expect(await own.pay({ paidOn: '2027-02-03', amount: '4000', booksAccountId: undefined })).toMatchObject({ payments: [{ account: null }] });
    expect((await own.dueOf(own.hr)).books).toMatchObject({ notThere: true, notBooked: '5320.00' });
    expect(await refusal(own.pay({ amount: '5320' }))).toBe('NO_APPROVAL_ENTRY');
    const [{ employeeId }] = await prisma.payslip.findMany({ where: { runId: own.runId }, take: 1, select: { employeeId: true } });
    expect(await isInPaidDue(prisma, own.companyId, employeeId)).toBe(false);
    await own.pay({ amount: '5320', unpaidInBooks: true });
    // Whoever hides this pay now hears that the books have it.
    expect([await isInPaidDue(prisma, own.companyId, employeeId), await isInPaidDue(prisma, own.companyId, randomUUID())]).toEqual([true, false]);
    // What was entered by hand is not in this test, so the payment stands alone.
    expect(await own.balances(['2172', '5225', '1121'])).toEqual(['5320.00', '0.00', '-5320.00']);
  });

  it('a payment from before the books is kept without an entry when it fits into what is not there, also after a later run was booked', async () => {
    const own = await company({ startsOn: '2027-02-05' });
    await own.missedInFebruary();
    expect((await own.dueOf(own.hr)).books).toMatchObject({ notBooked: '9320.00' });
    // 1,000 more than what was owed before the start.
    expect(await refusal(own.pay({ paidOn: '2027-02-03', amount: '10320', booksAccountId: undefined }))).toBe('amount');
    expect(await own.pay({ paidOn: '2027-02-03', booksAccountId: undefined })).toMatchObject({ payments: [{ account: null }], books: { notThere: false } });
    // The 1,000 stand at B alone, and nobody has to say anything.
    await own.pay({ amount: '1000' });
    expect([await own.balances(['2172'], 'A'), await own.balances(['2172'], 'B')]).toEqual([['0.00'], ['0.00']]);
  });

  it('an account is free again once the only payment on it was taken back', async () => {
    const own = await company({ startsOn: '2027-02-05' });
    const { version } = await own.as(() => accounts.get(own.owner));
    const choose = () => own.as(() => accounts.set(own.owner, 'PF', { accountId: own.otherId, version }));
    const { payments } = await own.pay({ unpaidInBooks: true });
    expect(await refusal(choose())).toBe('ACCOUNT_IN_USE');
    await own.takeBack(payments![0].id);
    expect((await choose()).rows.find(({ row }) => row === 'PF')).toMatchObject({ account: { id: own.otherId }, isStart: false });
  });

  it('of two payments in the books the newer one is taken back first', async () => {
    const own = await company();
    await own.pay({ challan: 'CH-X' });
    const { payments } = await own.pay({ challan: 'CH-Y' });
    const idOf = (challan: string) => payments!.find((one) => one.challan === challan)!.id;
    expect(payments!.map(({ challan, newerFirst }) => [challan, newerFirst])).toEqual([['CH-X', true], ['CH-Y', false]]);
    expect(await refusal(own.takeBack(idOf('CH-X')))).toBe('NEWER_FIRST');
    for (const challan of ['CH-Y', 'CH-X']) await own.takeBack(idOf(challan));
    await own.pay();
    expect([await own.balances(['2172'], 'A'), await own.balances(['2172'], 'B')]).toEqual([['0.00'], ['0.00']]);
  });

  it('a run that is approved again after its PF was paid puts the admin charge right, once', async () => {
    const own = await company({ admin: 800 });
    const costs = async () => own.balances(['5225', '2172', '1121']);
    // Twice 2,250 and 800, where 500 is due.
    expect(await costs()).toEqual(['5300.00', '-9620.00', '0.00']);
    const { payments } = await own.pay();
    expect(await costs()).toEqual(['5000.00', '0.00', '-9320.00']);
    await own.approveAgain(500);
    expect(await costs()).toEqual(['5000.00', '0.00', '-9320.00']);
    expect((await own.dueOf(own.hr)).state).toBe('PAID');
    await own.approveAgain(800);
    expect(await costs()).toEqual(['5000.00', '0.00', '-9320.00']);
    await own.approveAgain(500);
    await own.takeBack(payments![0].id);
    expect(await costs()).toEqual(['5000.00', '-9320.00', '0.00']);
  });

  describe('the admin charge of a month', () => {
    const JANUARY = '2027-01';
    type Own = Awaited<ReturnType<typeof company>>;
    /** The Owner's run with wages of 40,000 first and then that of HR with 100,000: each has 500, and 700 is due on both. Shares are 4,800 and 12,000. */
    async function twoRuns() {
      const own = await company({ withRun: false });
      const small = await own.runOf(JANUARY, [{ month: JANUARY, wages: 40_000, share: 4_800 }], { pfAdmin: 500, ownerOnly: true, shop: 'B' });
      await own.runOf(JANUARY, [{ month: JANUARY, wages: 100_000, share: 12_000 }], { pfAdmin: 500 });
      const pay = async (more: object = {}) => {
        const before = new Set((await own.dueOf(own.owner)).payments!.map(({ id }) => id));
        return (await own.pay({ amount: '17500', knowsBooks: true, ...more }, { user: own.owner })).payments!.find(({ id }) => !before.has(id))!.id;
      };
      return { ...own, small, pay };
    }
    /** The cost, what is owed at both shops and at each of them, and the bank. */
    const all = async (own: Pick<Own, 'balances'>) => [...(await own.balances(['5225', '2172'])), ...(await own.balances(['2172'], 'A')), ...(await own.balances(['2172'], 'B')), ...(await own.balances(['1121']))];
    const RIGHT = ['700.00', '0.00', '0.00', '0.00', '-17500.00'];

    // X pays all, Y is entered by mistake and taken back, and the small run is approved again and has 200 then.
    type Two = Awaited<ReturnType<typeof twoRuns>>;
    const again = ({ approveAgain, small }: Two) => approveAgain(200, small);
    const mistake = (own: Two) => own.pay({ amount: '0', interest: '120' });
    const ORDERS: [string, (own: Two) => Promise<unknown>][] = [
      ['approved again before Y is taken back', async (own) => { await own.pay(); const y = await mistake(own); await again(own); await own.takeBack(y, own.owner); }],
      ['approved again before Y', async (own) => { await own.pay(); await again(own); await own.takeBack(await mistake(own), own.owner); }],
      ['approved again at the end', async (own) => { await own.pay(); await own.takeBack(await mistake(own), own.owner); await again(own); }],
      ['approved again before all', async (own) => { await again(own); await own.pay(); await own.takeBack(await mistake(own), own.owner); }],
      ['paid while the run is sent back', async (own) => {
        await own.sendBack(own.small);
        await own.pay();
        const y = await mistake(own);
        await prisma.payrollRun.update({ where: { id: own.small }, data: { pfAdmin: 200 } });
        await own.approve(own.small);
        await own.takeBack(y, own.owner);
      }],
      ['paid twice in full, and once taken back', async (own) => { await own.pay(); const y = await own.pay(); await again(own); await own.takeBack(y, own.owner); }],
    ];
    for (const [name, steps] of ORDERS) it(`ends with the same balances: ${name}`, async () => {
      const own = await twoRuns();
      expect(await own.balances(['5225', '2172'])).toEqual(['1000.00', '-17800.00']);
      await steps(own);
      expect(await all(own)).toEqual(RIGHT);
      expect(await own.dueOf(own.owner)).toMatchObject({ amount: '17500.00', state: 'PAID' });
    });

    it('follows a run that is sent back and not approved again', async () => {
      const own = await twoRuns();
      await own.pay();
      expect(await all(own)).toEqual(RIGHT);
      await own.sendBack(own.small);
      // 500 are due on 100,000. The share of 4,800 and 200 are paid too much, and stay at the main shop.
      expect(await all(own)).toEqual(['500.00', '5000.00', '5000.00', '0.00', '-17500.00']);
    });

    it('of an earlier month follows a later run that brought arrears for it and lost them again', async () => {
      const own = await company({ withRun: false });
      const [NOVEMBER, DECEMBER] = ['2026-11', '2026-12'];
      await own.runOf(NOVEMBER, [{ month: NOVEMBER, wages: 100_000, share: 12_000 }], { pfAdmin: 500 });
      // Without a share, so that only the charge is seen.
      const december = await own.runOf(DECEMBER, [{ month: DECEMBER, wages: 100_000, share: 12_000 }, { month: NOVEMBER, wages: 40_000, share: 0 }], { pfAdmin: 500 });
      await own.pay({ amount: '12700' }, { id: 'PF-2026-11' });
      // December itself has 12,500 that nobody has paid.
      expect(await own.balances(['5225', '2172'])).toEqual(['1200.00', '-12500.00']);
      await own.sendBack(december);
      await prisma.payslipStatutory.deleteMany({ where: { payslip: { runId: december }, month: parseDay('2026-11-01') } });
      await own.approve(december);
      // 500 of each month, and 200 were paid too much.
      expect(await own.balances(['5225', '2172'])).toEqual(['1000.00', '-12300.00']);
    });

    it('moves with the default shop when the run is approved again', async () => {
      const own = await company();
      await own.pay();
      await prisma.hrPayroll.update({ where: { companyId: own.companyId }, data: { defaultShopId: own.shops.B } });
      await own.approveAgain(500);
      expect([await own.balances(['2172'], 'A'), await own.balances(['2172'], 'B')]).toEqual([['0.00'], ['0.00']]);
    });

    it('has the day of the payment, or today when that month is closed in the books', async () => {
      const own = await twoRuns();
      await own.pay({ paidOn: '2027-01-31' });
      const days = async () => (await own.entries('PAYROLL_DUES_CHARGE')).map(({ sourceEvent, postingDate }) => [sourceEvent, postingDate.toISOString().slice(0, 10)]);
      expect(await days()).toEqual([['POST', '2027-01-31']]);
      await own.pay({ paidOn: '2027-02-10', amount: '0', interest: '120' });
      expect(await days()).toHaveLength(1);
      await prisma.payrollRun.update({ where: { id: own.small }, data: { bookedPfAdmin: 400 } });
      await prisma.accountingPeriod.updateMany({ where: { companyId: own.companyId, startDate: parseDay('2027-01-01') }, data: { status: 'LOCKED' } });
      await own.pay({ paidOn: '2027-02-11', amount: '0', interest: '10' });
      expect(await days()).toEqual([['POST', '2027-01-31'], ['REVERSE:POST', '2027-02-12'], ['REPOST:1', '2027-02-11']]);
      expect(JSON.stringify(await own.entries('PAYROLL_DUES_CHARGE'))).not.toMatch(/Person|Owner/);
    });

    it('stops with a sentence when an account takes no entry', async () => {
      const own = await twoRuns();
      await own.pay();
      await prisma.glAccount.updateMany({ where: { companyId: own.companyId, code: '5225' }, data: { isFrozen: true } });
      expect(await refusal(own.sendBack(own.small))).toBe('NO_ACCOUNT');
    });
  });

  it('whoever may not know a payment waits for the Owner, and hears no amount', async () => {
    const own = await company({ startsOn: '2027-02-05' });
    const { id: employeeId } = await prisma.employee.create({ data: { companyId: own.companyId, employeeCode: `E${++seq}`, name: `Person ${seq}`, shopId: own.shops.A, joiningDate: parseDay('2026-01-01') } });
    await prisma.employee.update({ where: { id: employeeId }, data: { payHiddenAt: new Date('2027-02-11T06:00:00Z') } });
    const mine = await own.pay({ amount: '1000', unpaidInBooks: true });
    await own.pay({ amount: '4410', holdsHidden: true, unpaidInBooks: true, knowsBooks: true }, { user: own.owner });
    expect(await own.dueOf(own.hr)).toMatchObject({ paid: null, payments: null, books: null });
    const heard: unknown[] = [];
    // Whatever amount and day are tried, and whatever is confirmed or left out, the answer is the same.
    for (const more of [{}, { unpaidInBooks: true }, { amount: '1' }, { amount: '99999' }, { paidOn: '2027-02-03', booksAccountId: undefined }, { booksAccountId: undefined }]) {
      heard.push(await own.pay(more).then(() => 'done', (error: HttpException) => error.getResponse()));
    }
    expect(new Set(heard.map((one) => JSON.stringify(one))).size).toBe(1);
    expect(heard[0]).toMatchObject({ code: 'OWNER_ONLY', message: expect.not.stringMatching(/\d/) });
    expect(await refusal(own.takeBack(mine.payments![0].id))).toBe('NOT_FOUND');
  });

  it('a run that stands in the books is not paid before they start', async () => {
    const own = await company({ startsOn: '2027-01-20' });
    expect(await refusal(own.pay({ paidOn: '2027-01-19' }))).toBe('paidOn');
  });

  it('a payment that others do not see goes into the books only once the Owner knows that they show it', async () => {
    const own = await company({ isOwners: true });
    expect((await own.dueOf(own.owner)).books).toMatchObject({ mustKnow: expect.stringMatching(/^Everybody who can open the books sees this payment.* Person \d+ and Person \d+ are each the only one of it in a shop/) });
    expect(await own.dueOf(own.hr)).toBeUndefined();
    expect(await refusal(own.pay({}, { user: own.owner }))).toBe('BOOKS_SHOW_PAY');
    expect(await own.entries()).toEqual([]);
    await own.pay({ knowsBooks: true }, { user: own.owner });
    expect(await own.balances(['2172'])).toEqual(['0.00']);
    expect(JSON.stringify(await own.entries())).not.toMatch(/Person|Owner/);
  });
});

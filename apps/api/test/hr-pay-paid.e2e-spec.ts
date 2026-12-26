import { randomUUID } from 'node:crypto';
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { BillingCycle, type Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { parseDay } from '../src/modules/payroll/pay-lines';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const MIGRATIONS = ['20270724120000_hr_hold_kind', '20270724121000_hr_payments', '20270724122000_hr_hold_input'];

/** What the database keeps of the payments of a run (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('payments of the new payroll (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Payment = Partial<Prisma.HrPaymentUncheckedCreateInput>;
  type File = Partial<Prisma.HrPaymentFileUncheckedCreateInput>;
  type Input = Partial<Prisma.HrPayInputUncheckedCreateInput>;

  /** With one person who has an account, and an approved run of January 2027. */
  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `PP${tag}${++seq}`, companyName: `Paid ${tag} ${seq}` } });
    companies.push(companyId);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
    const { id: accountId } = await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', applied: true, enteredAt: new Date() } });
    const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'APPROVED', netTotal: 9_000 } });
    const now = new Date();
    const sheet = { companyId, runId, ownerOnly: false, no: 1, layout: 'GENERAL 1', format: 'xlsx', employeeIds: [employeeId], total: 9_000, sha256: 'a'.repeat(64), madeById: randomUUID(), madeAt: now };
    return {
      companyId, employeeId, accountId, runId,
      payment: (more: Payment = {}) => prisma.hrPayment.create({ data: { companyId, runId, employeeId, amount: 9_000, changedById: randomUUID(), changedAt: now, createdAt: now, ...more } }),
      file: (more: File = {}) => prisma.hrPaymentFile.create({ data: { ...sheet, ...more } }),
      input: (more: Input = {}) => prisma.hrPayInput.create({ data: { companyId, employeeId, month: parseDay('2027-01-01'), kind: 'HOLD', reason: 'Keys', key: randomUUID(), enteredById: randomUUID(), enteredAt: now, ...more } }),
    };
  }
  /** The rule of the database that refuses a write, or 'written'. */
  const refusedBy = (write: Promise<unknown>) => write.then(() => 'written', (error: Error) => /constraint \\?"(\w+)/.exec(`${error.message} ${JSON.stringify(error)}`)?.[1] ?? error);

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
  });
  afterAll(async () => {
    if (!prisma) return;
    // Files keep their run.
    await prisma.hrPayment.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.hrPaymentFile.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('a run and a person have one payment that is open, held or paid', async () => {
    const { accountId, payment, runId } = await company();
    const [paidOn, undoneOn] = [parseDay('2027-02-04'), parseDay('2027-02-05')];
    const paid = { state: 'PAID', how: 'BANK', paidOn, reference: 'N1', bankAccountId: accountId } as const;
    const { id } = await payment();
    for (const second of [{}, { state: 'HELD', reason: 'Keys' }, paid] as Payment[]) await expect(payment(second)).rejects.toMatchObject({ code: 'P2002' });
    await prisma.hrPayment.update({ where: { id }, data: paid });
    await expect(payment()).rejects.toMatchObject({ code: 'P2002' });
    // Once it came back the person has to be paid again, however often that happens.
    await prisma.hrPayment.update({ where: { id }, data: { state: 'CAME_BACK', undoneOn, reason: 'Account closed' } });
    await payment({ ...paid, state: 'MISTAKE', undoneOn, reason: 'Never sent' });
    await payment();
    await expect(payment()).rejects.toMatchObject({ code: 'P2002' });
    expect(await prisma.hrPayment.count({ where: { runId } })).toBe(3);
  });

  it('each state has what belongs to it and nothing else', async () => {
    const { accountId, payment, file, runId } = await company();
    const { id: fileId } = await file();
    const [paidOn, undoneOn] = [parseDay('2027-02-04'), parseDay('2027-02-05')];
    const cash = { state: 'PAID', how: 'CASH', paidOn } as const;
    const bank = { state: 'PAID', how: 'BANK', paidOn, reference: 'N1', bankAccountId: accountId } as const;
    const undone = { ...bank, state: 'CAME_BACK', undoneOn, reason: 'Closed' } as const;
    const bad: [string, Payment][] = [
      ['open with a day', { paidOn }], ['open with a reason', { reason: 'x' }], ['open in a file without the account', { fileId }], ['open with an account and no file', { bankAccountId: accountId }],
      ['held without a reason', { state: 'HELD' }], ['held in a file', { state: 'HELD', reason: 'x', fileId, bankAccountId: accountId }],
      ['paid without a way', { state: 'PAID', paidOn }], ['paid without a day', { state: 'PAID', how: 'CASH' }], ['a cheque without its number', { ...cash, how: 'CHEQUE' }],
      ['a transfer without the account', { ...bank, bankAccountId: null }], ['UPI without the account', { ...cash, how: 'UPI', reference: 'U1' }], ['cash with an account', { ...cash, bankAccountId: accountId }],
      ['cash by a file', { ...cash, fileId }], ['paid with a reason', { ...cash, reason: 'x' }], ['paid and undone', { ...cash, undoneOn }],
      ['came back without a day', { ...undone, undoneOn: null }], ['came back without a reason', { ...undone, reason: null }], ['came back before it was paid', { ...undone, undoneOn: parseDay('2027-02-03') }],
      ['a mistake without a reason', { ...undone, state: 'MISTAKE', reason: null }],
    ];
    for (const [what, more] of bad) expect([what, await refusedBy(payment(more))]).toEqual([what, 'hr_payments_state_check']);
    for (const amount of [0, -1]) expect(await refusedBy(payment({ amount }))).toBe('hr_payments_amount_check');
    const good: Payment[] = [{}, { fileId, bankAccountId: accountId }, { state: 'HELD', reason: 'x' }, cash, bank, { ...bank, fileId }, { ...bank, how: 'UPI' }, undone, { ...undone, state: 'MISTAKE', undoneOn: paidOn }];
    for (const more of good) {
      expect([more, await refusedBy(payment(more))]).toEqual([more, 'written']);
      await prisma.hrPayment.deleteMany({ where: { runId } });
    }
  });

  it('the files of a run are counted, apart for those of the Owner alone', async () => {
    const { file } = await company();
    await file();
    await file({ ownerOnly: true });
    await file({ no: 2 });
    await expect(file({ no: 2 })).rejects.toMatchObject({ code: 'P2002' });
    for (const more of [{ no: 0 }, { total: 0 }, { employeeIds: [] }, { format: 'pdf' }] as File[]) expect([more, await refusedBy(file({ no: 3, ...more }))]).toEqual([more, 'hr_payment_files_content_check']);
  });

  it('nothing that a payment names can go, and everything goes with the company', async () => {
    const { accountId, companyId, employeeId, runId, payment, file } = await company();
    const { id: fileId } = await file();
    await payment({ fileId, bankAccountId: accountId });
    expect(await refusedBy(prisma.hrPaymentFile.delete({ where: { id: fileId } }))).toBe('hr_payments_file_id_fkey');
    expect(await refusedBy(prisma.payrollRun.delete({ where: { id: runId } }))).toBe('hr_payment_files_run_id_fkey');
    expect(await refusedBy(prisma.hrBankAccount.delete({ where: { id: accountId } }))).toBe('hr_payments_bank_account_id_fkey');
    expect(await refusedBy(prisma.employee.delete({ where: { id: employeeId } }))).toMatch(/^hr_payments_/);
    await deleteTestCompanies(prisma, [companyId]);
    expect(await prisma.hrPayment.count({ where: { companyId } })).toBe(0);
  });

  it('a salary is held once for a person and month, without an amount or a number', async () => {
    const { input } = await company();
    const { id } = await input();
    await expect(input()).rejects.toMatchObject({ code: 'P2002' });
    await input({ month: parseDay('2027-02-01') });
    await prisma.hrPayInput.update({ where: { id }, data: { takenOutAt: new Date(), takenOutById: randomUUID() } });
    await input();
    for (const more of [{ amount: 1 }, { number: 1 }]) expect(await refusedBy(input({ month: parseDay('2027-03-01'), ...more }))).toBe('hr_pay_inputs_value_check');
  });

  it('another company neither reads nor writes a payment or a bank file', async () => {
    const [a, b] = [await company(), await company()];
    const [{ id }, { id: fileId }] = [await b.payment(), await b.file()];
    const as = <T>(companyId: string, work: () => Promise<T>) => TenantContext.run({ companyId, inRLSTx: false, systemAccess: false }, async () => await work());
    const seen = async () => [await prisma.hrPayment.count({ where: { id } }), await prisma.hrPaymentFile.count({ where: { id: fileId } })];
    expect([await as(a.companyId, seen), await as(b.companyId, seen)]).toEqual([[0, 0], [1, 1]]);
    expect(await as(a.companyId, () => prisma.hrPayment.updateMany({ where: { id }, data: { amount: 1 } }))).toEqual({ count: 0 });
    expect(await as(a.companyId, () => prisma.hrPaymentFile.updateMany({ where: { id: fileId }, data: { total: 1 } }))).toEqual({ count: 0 });
    await expect(as(a.companyId, () => b.payment({ state: 'MISTAKE', how: 'CASH', paidOn: parseDay('2027-02-04'), undoneOn: parseDay('2027-02-04'), reason: 'x' }))).rejects.toThrow(/row-level security/);
    await expect(as(a.companyId, () => b.file({ no: 2 }))).rejects.toThrow(/row-level security/);
  });

  it('each kind of what is typed has an amount, a number or neither, and a kind that nobody named is refused', async () => {
    const { input } = await company();
    const now = { month: parseDay('2027-04-01') };
    for (const [more, answer] of [
      [{ kind: 'INCOME_TAX', amount: 1 }, 'written'], [{ kind: 'INCOME_TAX', amount: 0 }, 'refused'], [{ kind: 'INCOME_TAX' }, 'refused'], [{ kind: 'INCOME_TAX', amount: 1, number: 1 }, 'refused'],
      [{ kind: 'UNPAID_DAYS', number: 1 }, 'written'], [{ kind: 'UNPAID_DAYS' }, 'refused'], [{ kind: 'UNPAID_DAYS', number: 1, amount: 1 }, 'refused'],
    ] as [Input, string][]) expect([more, await refusedBy(input({ ...now, ...more }))]).toEqual([more, answer === 'written' ? answer : 'hr_pay_inputs_value_check']);
    const [{ definition }] = await prisma.$queryRaw<{ definition: string }[]>`SELECT pg_get_constraintdef(oid) AS definition FROM pg_constraint WHERE conname = 'hr_pay_inputs_value_check'`;
    for (const kind of await prisma.$queryRaw<{ kind: string }[]>`SELECT unnest(enum_range(NULL::"HrPayInputKind"))::text AS kind`) expect(definition).toContain(`'${kind.kind}'`);
    expect(definition).toMatch(/ELSE false/i);
  });

  it('the migrations can run again', async () => {
    const { payment } = await company();
    const { id } = await payment();
    for (const name of MIGRATIONS) {
      const sql = readFileSync(join(__dirname, '../prisma/migrations', name, 'migration.sql'), 'utf8');
      await prisma.$executeRawUnsafe(`DO $run$ BEGIN EXECUTE $script$${sql}$script$; END $run$`);
    }
    expect(await prisma.hrPayment.count({ where: { id } })).toBe(1);
  });
});

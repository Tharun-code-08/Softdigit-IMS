import { randomUUID } from 'node:crypto';
import { BillingCycle, type Prisma, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

/** What the database keeps of a payment that the bank has (no Redis, no HTTP). */
(process.env.DATABASE_URL ? describe : describe.skip)('a payment that the bank has (e2e)', () => {
  const tag = randomUUID().slice(0, 6).toUpperCase();
  let prisma: PrismaService;
  const companies: string[] = [];
  let seq = 0;
  jest.setTimeout(120_000);

  type Payment = Partial<Prisma.HrPaymentUncheckedCreateInput>;

  async function company() {
    const plan = { subscriptionPlan: SubscriptionPlan.PLUS, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY };
    const { id: companyId } = await prisma.company.create({ data: { ...plan, companyCode: `BK${tag}${++seq}`, companyName: `Bank ${tag} ${seq}` } });
    companies.push(companyId);
    const { id: employeeId } = await prisma.employee.create({ data: { companyId, employeeCode: `E-${++seq}`, name: 'Asha' } });
    const { id: accountId } = await prisma.hrBankAccount.create({ data: { companyId, employeeId, way: 'BANK', holder: 'Asha', ifsc: 'HDFC0000123', applied: true, enteredAt: new Date() } });
    const { id: runId } = await prisma.payrollRun.create({ data: { companyId, periodYear: 2027, periodMonth: 1, method: 'FULL', status: 'APPROVED', netTotal: 9_000 } });
    const now = new Date();
    return {
      companyId, accountId,
      payment: (more: Payment = {}) => prisma.hrPayment.create({ data: { companyId, runId, employeeId, amount: 9_000, changedById: randomUUID(), changedAt: now, createdAt: now, ...more } }),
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
    await prisma.hrPayment.deleteMany({ where: { companyId: { in: companies } } });
    await prisma.payrollRun.deleteMany({ where: { companyId: { in: companies } } });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('has the account that the money goes to and nothing of a payment that was made', async () => {
    const { accountId, payment } = await company();
    const sent = { state: 'SENT', bankAccountId: accountId } as const;
    const bad: [string, Payment][] = [
      ['without the account', { state: 'SENT' }], ['with a way', { ...sent, how: 'BANK' }], ['with a day', { ...sent, paidOn: new Date('2027-02-04') }],
      ['with a reference', { ...sent, reference: 'N1' }], ['with a reason', { ...sent, reason: 'x' }],
    ];
    for (const [what, more] of bad) expect([what, await refusedBy(payment(more))]).toEqual([what, 'hr_payments_state_check']);
    await expect(payment(sent)).resolves.toMatchObject({ state: 'SENT' });
  });

  it('counts as the one payment of the person in the run', async () => {
    const { accountId, payment } = await company();
    await payment({ state: 'SENT', bankAccountId: accountId });
    await expect(payment()).rejects.toMatchObject({ code: 'P2002' });
    await expect(payment({ state: 'SENT', bankAccountId: accountId })).rejects.toMatchObject({ code: 'P2002' });
  });
});

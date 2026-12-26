import { randomUUID } from 'crypto';
import { BillingCycle, SubscriptionPlan, SubscriptionStatus } from '@prisma/client';
import { TenantContext } from '../src/common/tenant/tenant-context';
import { BillingRefundService } from '../src/modules/billing/billing-refund.service';
import { OnboardingBillingService } from '../src/modules/billing/onboarding-billing.service';
import { PrismaService } from '../src/prisma/prisma.service';
import { deleteTestCompanies } from './helpers/delete-test-companies';

const DAY = 24 * 3600_000;
const PAID = 100_000;

/** Refunds of the first payment of a company, on a real database. No money moves, and nothing is sent. */
(process.env.DATABASE_URL ? describe : describe.skip)('Refunds of the first payment (e2e)', () => {
  const tag = randomUUID().slice(0, 8);
  const companies: string[] = [];
  const keys: string[] = [];
  let prisma: PrismaService;
  let refunds: BillingRefundService;
  let seq = 0;
  jest.setTimeout(120_000);

  const sys = <T>(work: () => Promise<T>) => TenantContext.runWithSystemAccess(work);

  /** A company with 90 paid days left, and the payment that opened it. */
  const paid = () => sys(async () => {
    const name = `rf-${tag}-${++seq}`;
    const endsAt = new Date(Date.now() + 90 * DAY);
    const { id: companyId } = await prisma.company.create({ data: { companyCode: name, companyName: name, subscriptionPlan: SubscriptionPlan.PRO, subscriptionStatus: SubscriptionStatus.ACTIVE, billingCycle: BillingCycle.YEARLY, subscriptionEndsAt: endsAt } });
    companies.push(companyId);
    const terms = { plan: SubscriptionPlan.PRO, billingCycle: BillingCycle.YEARLY, amountPaise: PAID, companyId };
    await prisma.signupIntent.create({ data: { ...terms, pricingVersion: 'test', status: 'SUBSCRIPTION_ACTIVE', sessionHash: `${name}-s`, stateHash: `${name}-t`, nonceHash: `${name}-n`, oauthExpiresAt: endsAt, expiresAt: endsAt, orderId: `${name}-order` } });
    const { id: paymentId } = await prisma.subscriptionPayment.create({ data: { ...terms, razorpayOrderId: `${name}-order`, razorpayPaymentId: `${name}-pay`, status: 'paid', consumedAt: new Date(), verifiedAt: new Date() } });
    return { companyId, paymentId, razorpayPaymentId: `${name}-pay`, endsAt };
  });
  type Paid = Awaited<ReturnType<typeof paid>>;

  const newRefund = () => {
    const refundId = `rfnd_${tag}${++seq}`;
    keys.push(`razorpay:refund.processed:${refundId}`);
    return refundId;
  };
  /** The message of the provider. */
  const message = ({ razorpayPaymentId }: Paid, amountPaise: number, refundId = newRefund()) => sys(() => refunds.recordRefund({ razorpayPaymentId, refundId, amountPaise }));
  /** As the Control Center records one, with its id. */
  const byHand = ({ paymentId }: Paid, amountPaise: number, refundId = newRefund()) => sys(() => prisma.$transaction(async (tx) => {
    await tx.idempotencyKey.create({ data: { key: `razorpay:refund.processed:${refundId}`, scope: 'razorpay-webhook', result: { paymentId, recordedBy: 'control-center' } } });
    await refunds.recordManualRefund(tx, { paymentId, refundedPaise: amountPaise, refundedAt: new Date(), amountPaise, reference: refundId, status: amountPaise >= PAID ? 'refunded' : 'partially_refunded' });
    return refundId;
  }));
  const now = ({ companyId, paymentId, endsAt }: Paid) => sys(async () => {
    const { subscriptionStatus, subscriptionEndsAt } = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    const { refundedPaise } = await prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId } });
    const hasEnded = subscriptionEndsAt!.getTime() <= Date.now();
    if (!hasEnded) expect(subscriptionEndsAt).toEqual(endsAt);
    return [refundedPaise, subscriptionStatus, hasEnded ? 'ended' : 'goes on'];
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const onboarding = new OnboardingBillingService(prisma, {} as never, { clearWriteBlockCache: () => undefined } as never, {} as never);
    refunds = new BillingRefundService(prisma, onboarding, {} as never, { onPaymentRefunded: async () => undefined } as never);
  });
  afterAll(async () => {
    if (!prisma) return;
    await sys(async () => {
      await prisma.idempotencyKey.deleteMany({ where: { key: { in: keys } } });
      await prisma.signupIntent.deleteMany({ where: { companyId: { in: companies } } });
      await prisma.subscriptionPayment.deleteMany({ where: { companyId: { in: companies } } });
    });
    await deleteTestCompanies(prisma, companies);
    await prisma.$disconnect();
  });

  it('a part leaves the paid time, and the rest ends it', async () => {
    const first = await paid();
    await message(first, 40_000);
    expect(await now(first)).toEqual([40_000, 'SUSPENDED', 'goes on']);
    await message(first, 60_000);
    expect(await now(first)).toEqual([PAID, 'SUSPENDED', 'ended']);
  });

  it('parts at the same moment add up, and the paid time ends', async () => {
    const first = await paid();
    expect(await Promise.all([25_000, 25_000, 25_000, 25_000].map((part) => message(first, part)))).toEqual(Array(4).fill('recorded'));
    expect(await now(first)).toEqual([PAID, 'SUSPENDED', 'ended']);
  });

  it('one recorded by hand before the message of the provider counts once, and the paid time ends with the message', async () => {
    const first = await paid();
    const refundId = await byHand(first, PAID);
    expect(await now(first)).toEqual([PAID, 'ACTIVE', 'goes on']);
    expect(await message(first, PAID, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual([PAID, 'SUSPENDED', 'ended']);
    // The same message once more changes nothing.
    const later = new Date(Date.now() + 10 * DAY);
    await sys(() => prisma.company.update({ where: { id: first.companyId }, data: { subscriptionStatus: 'ACTIVE', subscriptionEndsAt: later } }));
    expect(await message(first, PAID, refundId)).toBe('duplicate');
    expect(await sys(() => prisma.company.findUniqueOrThrow({ where: { id: first.companyId }, select: { subscriptionStatus: true, subscriptionEndsAt: true } }))).toEqual({ subscriptionStatus: 'ACTIVE', subscriptionEndsAt: later });
  });

  it('a part recorded by hand and the message about the rest', async () => {
    const first = await paid();
    const refundId = await byHand(first, 30_000);
    expect(await message(first, 30_000, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual([30_000, 'ACTIVE', 'goes on']);
    await message(first, 70_000);
    expect(await now(first)).toEqual([PAID, 'SUSPENDED', 'ended']);
  });
});

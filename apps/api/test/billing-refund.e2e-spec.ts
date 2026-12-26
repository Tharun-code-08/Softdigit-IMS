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
  let onboarding: OnboardingBillingService;
  /** What the admins were told. */
  const told: { paymentId: string; isWhole: boolean; isClosed: boolean; recordedPaise: number | null; refundedPaise: number; wrongPayment: { companyName: string; recordedPaise: number; isClosed: boolean } | null }[] = [];
  const news = ({ paymentId }: { paymentId: string }) => told.filter((n) => n.paymentId === paymentId).map((n) => [n.refundedPaise, n.recordedPaise, n.isClosed]);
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
    return { name, companyId, paymentId, razorpayPaymentId: `${name}-pay`, endsAt };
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
  const byHand = ({ paymentId }: Paid, amountPaise: number, before = 0, refundId = newRefund()) => sys(() => prisma.$transaction(async (tx) => {
    await tx.idempotencyKey.create({ data: { key: `razorpay:refund.processed:${refundId}`, scope: 'razorpay-webhook', result: { paymentId, recordedBy: 'control-center' } } });
    await refunds.recordManualRefund(tx, { paymentId, refundedPaise: before + amountPaise, refundedAt: new Date(), amountPaise, reference: refundId, status: before + amountPaise >= PAID ? 'refunded' : 'partially_refunded' });
    return refundId;
  }));
  const company = ({ companyId }: Paid) => sys(() => prisma.company.findUniqueOrThrow({ where: { id: companyId }, select: { subscriptionPlan: true, subscriptionStatus: true, subscriptionEndsAt: true } }));
  /** As support opens a company again. */
  const reopen = async (first: Paid) => {
    await sys(() => prisma.company.update({ where: { id: first.companyId }, data: { subscriptionStatus: 'ACTIVE', subscriptionEndsAt: new Date(Date.now() + 10 * DAY) } }));
    return company(first);
  };
  const history = ({ paymentId }: Paid) => sys(async () => {
    const { statusHistory } = await prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId } });
    return (statusHistory as { status: string; amountPaise: number; source: string }[]).map((line) => [line.status, line.amountPaise, line.source]);
  });
  /** What is refunded, and the state of the payment, the sign-up, the company and its paid time. */
  const open = (refundedPaise: number) => [refundedPaise, 'paid', 'SUBSCRIPTION_ACTIVE', 'ACTIVE', 'goes on'];
  const CLOSED = [PAID, 'refunded', 'CANCELLED', 'SUSPENDED', 'ended'];
  const now = ({ companyId, paymentId, endsAt }: Paid) => sys(async () => {
    const { subscriptionPlan, subscriptionStatus, subscriptionEndsAt } = await prisma.company.findUniqueOrThrow({ where: { id: companyId } });
    expect(subscriptionPlan).toBe('PRO');
    const { status: signup } = await prisma.signupIntent.findFirstOrThrow({ where: { companyId } });
    const { refundedPaise, status } = await prisma.subscriptionPayment.findUniqueOrThrow({ where: { id: paymentId } });
    const hasEnded = subscriptionEndsAt!.getTime() <= Date.now();
    if (!hasEnded) expect(subscriptionEndsAt).toEqual(endsAt);
    return [refundedPaise, status, signup, subscriptionStatus, hasEnded ? 'ended' : 'goes on'];
  });

  beforeAll(async () => {
    prisma = new PrismaService();
    await prisma.$connect();
    const subscriptions = { clearWriteBlockCache: () => undefined } as never;
    onboarding = new OnboardingBillingService(prisma, {} as never, subscriptions, {} as never);
    refunds = new BillingRefundService(prisma, onboarding, {} as never, { onPaymentRefunded: async (notice: (typeof told)[number]) => void told.push(notice) } as never, subscriptions);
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

  it('a part changes nothing but the refunded amount, and the rest closes the company', async () => {
    const first = await paid();
    await message(first, 40_000);
    expect(await now(first)).toEqual(open(40_000));
    await message(first, 10_000);
    expect(await now(first)).toEqual(open(50_000));
    await message(first, 50_000);
    expect(await now(first)).toEqual(CLOSED);
    expect(news(first)).toEqual([[40_000, null, false], [10_000, null, false], [50_000, null, true]]);
    expect(await history(first)).toEqual([['partially_refunded', 40_000, 'razorpay-webhook'], ['partially_refunded', 10_000, 'razorpay-webhook'], ['refunded', 50_000, 'razorpay-webhook']]);
  });

  it('the same message twice counts once, also at the same moment', async () => {
    const first = await paid();
    const refundId = newRefund();
    expect((await Promise.all([message(first, 40_000, refundId), message(first, 40_000, refundId)])).sort()).toEqual(['duplicate', 'recorded']);
    expect(await message(first, 40_000, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual(open(40_000));
    expect(await history(first)).toHaveLength(1);
  });

  it('parts at the same moment add up, and the last one closes the company', async () => {
    const first = await paid();
    expect(await Promise.all([25_000, 25_000, 25_000, 25_000].map((part) => message(first, part)))).toEqual(Array(4).fill('recorded'));
    expect(await now(first)).toEqual(CLOSED);
  });

  it('one recorded by hand before the message of the provider counts once, and the message closes the company', async () => {
    const first = await paid();
    const refundId = await byHand(first, PAID);
    expect(await now(first)).toEqual(open(PAID));
    expect(await message(first, PAID, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual(CLOSED);
    // The same message once more changes nothing.
    const reopened = await reopen(first);
    expect(await message(first, PAID, refundId)).toBe('duplicate');
    expect(await company(first)).toEqual(reopened);
    expect(news(first)).toEqual([[PAID, null, true]]);
  });

  it('a part recorded by hand and the message about the rest', async () => {
    const first = await paid();
    const refundId = await byHand(first, 30_000);
    expect(await message(first, 30_000, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual(open(30_000));
    await message(first, 70_000);
    expect(await now(first)).toEqual(CLOSED);
  });

  it('a message about a part, and the rest recorded by hand', async () => {
    const first = await paid();
    await message(first, 30_000);
    const refundId = await byHand(first, 70_000, 30_000);
    expect(await message(first, 70_000, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual(CLOSED);
  });

  it('two parts recorded by hand close the company once', async () => {
    const first = await paid();
    const one = await byHand(first, 30_000);
    const two = await byHand(first, 70_000, 30_000);
    await message(first, 30_000, one);
    expect(await now(first)).toEqual(CLOSED);
    const reopened = await reopen(first);
    await message(first, 70_000, two);
    expect(await company(first)).toEqual(reopened);
  });

  it('the amount of the provider counts when another one was recorded by hand', async () => {
    const first = await paid();
    const refundId = await byHand(first, PAID);
    expect(await message(first, 60_000, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual(open(60_000));
    expect(await message(first, 60_000, refundId)).toBe('duplicate');
    expect(await now(first)).toEqual(open(60_000));
    await message(first, 40_000);
    expect(await now(first)).toEqual(CLOSED);
    expect(news(first)).toEqual([[60_000, PAID, false], [40_000, null, true]]);
    expect(await history(first)).toEqual([['refunded', PAID, 'control-center'], ['partially_refunded', 60_000, 'razorpay-webhook'], ['refunded', 40_000, 'razorpay-webhook']]);
  });

  const ORDERS: [when: string, amounts: number[]][] = [['first', [60_000, 40_000]], ['last', [40_000, 60_000]]];
  for (const [when, amounts] of ORDERS) {
    it(`a refund of 60 that was recorded as 100 by hand and one of 40 make the whole amount, with the message about the corrected one ${when}`, async () => {
      const first = await paid();
      const refundId = await byHand(first, PAID);
      for (const amount of amounts) await message(first, amount, amount === 60_000 ? refundId : undefined);
      expect(await now(first)).toEqual(CLOSED);
      expect(news(first)).toEqual(when === 'first' ? [[60_000, PAID, false], [40_000, null, true]] : [[40_000, null, true], [60_000, PAID, true]]);
    });
  }

  it('a correction below the whole amount leaves the company closed and says so, and the rest closes it again', async () => {
    const first = await paid();
    const refundId = await byHand(first, 70_000);
    await message(first, 30_000);
    expect(await now(first)).toEqual(CLOSED);
    await message(first, 20_000, refundId);
    expect(await now(first)).toEqual([50_000, 'refunded', 'CANCELLED', 'SUSPENDED', 'ended']);
    expect(told.at(-1)).toMatchObject({ paymentId: first.paymentId, refundedPaise: 20_000, recordedPaise: 70_000, isWhole: false, isClosed: true });
    await reopen(first);
    await message(first, 50_000);
    expect(await now(first)).toEqual(CLOSED);
  });

  it('a refund that was recorded by hand on another payment counts on the one that the provider names', async () => {
    const [right, wrong] = [await paid(), await paid()];
    const refundId = await byHand(wrong, PAID);
    expect(await message(right, 60_000, refundId)).toBe('recorded');
    expect(await message(right, 60_000, refundId)).toBe('duplicate');
    expect(await now(right)).toEqual(open(60_000));
    expect(await now(wrong)).toEqual(open(0));
    expect(await history(wrong)).toEqual([['refunded', PAID, 'control-center'], ['refund_removed', 0, 'razorpay-webhook']]);
    expect(told.at(-1)).toMatchObject({ paymentId: right.paymentId, refundedPaise: 60_000, recordedPaise: null, wrongPayment: { companyName: wrong.name, recordedPaise: PAID, isClosed: false } });
  });

  it('a company that was closed with a refund of another payment stays closed, and the admins are told', async () => {
    const [right, wrong] = [await paid(), await paid()];
    const refundId = await byHand(wrong, 70_000);
    await message(wrong, 30_000);
    expect(await now(wrong)).toEqual(CLOSED);
    await message(right, 70_000, refundId);
    expect(await now(right)).toEqual(open(70_000));
    expect(await now(wrong)).toEqual([30_000, 'refunded', 'CANCELLED', 'SUSPENDED', 'ended']);
    expect(told.at(-1)).toMatchObject({ paymentId: right.paymentId, isClosed: false, wrongPayment: { companyName: wrong.name, recordedPaise: 70_000, isClosed: true } });
  });

  it('closing does not wait for a new row that names the company', async () => {
    const first = await paid();
    await sys(() => prisma.$transaction(async (tx) => {
      await tx.subscriptionPayment.create({ data: { companyId: first.companyId, plan: SubscriptionPlan.PRO, billingCycle: BillingCycle.YEARLY, amountPaise: PAID, razorpayOrderId: `rf-${tag}-${++seq}-order`, status: 'created' } });
      expect(await message(first, PAID)).toBe('recorded');
    }, { timeout: 30_000 }));
    expect(await now(first)).toEqual(CLOSED);
  });

  it('a purchase that is being applied at the same moment keeps the company open', async () => {
    const first = await paid();
    let refund: Promise<unknown> = Promise.resolve();
    await sys(() => prisma.$transaction(async (tx) => {
      await tx.$queryRaw`SELECT id FROM companies WHERE id = ${first.companyId}::uuid FOR UPDATE`;
      await tx.subscriptionPayment.create({ data: { companyId: first.companyId, plan: SubscriptionPlan.PRO, billingCycle: BillingCycle.YEARLY, amountPaise: PAID, razorpayOrderId: `rf-${tag}-${++seq}-order`, status: 'paid', consumedAt: new Date() } });
      refund = message(first, PAID);
      // Long enough for the refund to come to the company.
      await new Promise((done) => setTimeout(done, 1_000));
    }, { timeout: 20_000 }));
    expect(await refund).toBe('recorded');
    expect(await company(first)).toEqual({ subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE', subscriptionEndsAt: first.endsAt });
    expect(news(first)).toEqual([[PAID, null, false]]);
  });

  it('a refund that could not be finished leaves nothing behind, and its next message counts', async () => {
    const first = await paid();
    const second = await paid();
    const refundId = newRefund();
    const marked = await byHand(second, PAID);
    const closing = jest.spyOn(onboarding, 'refund').mockRejectedValue(new Error('stopped'));
    await expect(message(first, PAID, refundId)).rejects.toThrow('stopped');
    await expect(message(second, PAID, marked)).rejects.toThrow('stopped');
    closing.mockRestore();
    expect(await now(first)).toEqual(open(0));
    expect(await history(first)).toEqual([]);
    expect(await now(second)).toEqual(open(PAID));
    expect(await message(first, PAID, refundId)).toBe('recorded');
    expect(await now(first)).toEqual(CLOSED);
    expect(await message(second, PAID, marked)).toBe('duplicate');
    expect(await now(second)).toEqual(CLOSED);
  });

  it('a company that a part has suspended before stays so, and the rest ends its paid time', async () => {
    const first = await paid();
    await sys(async () => {
      await prisma.subscriptionPayment.update({ where: { id: first.paymentId }, data: { status: 'refunded', refundedPaise: 40_000, refundedAt: new Date() } });
      await prisma.signupIntent.updateMany({ where: { companyId: first.companyId }, data: { status: 'CANCELLED' } });
      await prisma.company.update({ where: { id: first.companyId }, data: { subscriptionStatus: 'SUSPENDED' } });
    });
    await message(first, 10_000);
    expect(await now(first)).toEqual([50_000, 'refunded', 'CANCELLED', 'SUSPENDED', 'goes on']);
    await message(first, 50_000);
    expect(await now(first)).toEqual(CLOSED);
  });
});

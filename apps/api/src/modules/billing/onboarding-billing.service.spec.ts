import { OnboardingBillingService } from './onboarding-billing.service';
import { SubscriptionService } from './subscription.service';

describe('Onboarding payment integrity', () => {
  function setup(overrides = {}) {
    const intent = { id: 'i1', status: 'PAYMENT_PENDING', companyId: 'c1', userId: 'u1', orderId: 'order1', amountPaise: 39900, plan: 'PRO', billingCycle: 'MONTHLY', securityVerifiedAt: new Date(), expiresAt: new Date(Date.now() + 3600000), ...overrides };
    const prisma = { signupIntent: { findUnique: jest.fn().mockResolvedValue(intent), findUniqueOrThrow: jest.fn().mockResolvedValue(intent), update: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }) },
      user: { findUnique: jest.fn().mockResolvedValue({ isActive: true, memberships: [{ status: 'ACTIVE', role: { name: 'OWNER' } }] }), update: jest.fn(), updateMany: jest.fn() },
      company: { findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'c1', isActive: true, subscriptionPlan: 'TRIAL' }), findUnique: jest.fn().mockResolvedValue({ subscriptionPlan: 'TRIAL', subscriptionEndsAt: null }), update: jest.fn() },
      subscriptionPayment: { create: jest.fn(), findUnique: jest.fn().mockResolvedValue({ status: 'paid', razorpayPaymentId: 'pay1' }), findFirst: jest.fn(), updateMany: jest.fn().mockResolvedValue({ count: 1 }), update: jest.fn(),
        findUniqueOrThrow: jest.fn().mockResolvedValue({ id: 'p1', plan: intent.plan, billingCycle: intent.billingCycle, changeMode: 'legacy', bonusMonths: 0 }) },
      $queryRaw: jest.fn(), $executeRaw: jest.fn(), $transaction: jest.fn() };
    prisma.$transaction.mockImplementation(work => work(prisma));
    const razorpay = { isConfigured: () => true, keyId: () => 'rzp_test', createOrder: jest.fn().mockResolvedValue({ orderId: 'neworder', amount: 39900, currency: 'INR' }), verifyPaymentSignature: jest.fn().mockReturnValue(true), fetchCapturedPayment: jest.fn().mockResolvedValue({ status: 'captured' }) };
    // The period rule is the real one (it reads only the transaction it is given).
    const subscriptions = { clearWriteBlockCache: jest.fn(), paidPeriodFor: SubscriptionService.prototype.paidPeriodFor };
    return { service: new OnboardingBillingService(prisma as any, razorpay as any, subscriptions as any, { resolveOwnerEmail: jest.fn().mockResolvedValue(null) } as any), prisma, razorpay, intent };
  }
  it('reuses an existing order rather than creating a duplicate charge', async () => {
    const { service, razorpay } = setup(); await expect(service.checkout('i1')).resolves.toMatchObject({ order_id: 'order1', amount: 39900 }); expect(razorpay.createOrder).not.toHaveBeenCalled();
  });
  it('creates a workspace-bound order using only the stored amount and plan', async () => {
    const { service, prisma, razorpay } = setup({ orderId: null, status: 'CHECKOUT_PENDING' }); await service.checkout('i1');
    expect(razorpay.createOrder).toHaveBeenCalledWith(expect.objectContaining({ amountPaise: 39900 }));
    expect(prisma.subscriptionPayment.create).toHaveBeenCalledWith({ data: expect.objectContaining({ companyId: 'c1', plan: 'PRO', amountPaise: 39900 }) });
  });
  it.each([{ expiresAt: new Date(0) }, { companyId: null }, { userId: null }, { loginOnly: true }, { status: 'FAILED' }])('rejects invalid checkout state %j', async (invalid) => {
    const { service, razorpay } = setup(invalid); await expect(service.checkout('i1')).rejects.toThrow('unavailable'); expect(razorpay.createOrder).not.toHaveBeenCalled();
  });
  it('rejects a payment from another signup order', async () => {
    const { service, razorpay } = setup(); await expect(service.verify('i1', 'other', 'pay1', 'signature')).rejects.toThrow('verification'); expect(razorpay.fetchCapturedPayment).not.toHaveBeenCalled();
  });
  it('rejects an invalid checkout signature', async () => {
    const { service, razorpay } = setup(); razorpay.verifyPaymentSignature.mockReturnValue(false); await expect(service.verify('i1', 'order1', 'pay1', 'bad')).rejects.toThrow('verification');
  });
  it('requires captured payment status, currency, amount and order from Razorpay', async () => {
    const { service, razorpay, prisma } = setup(); razorpay.fetchCapturedPayment.mockRejectedValue(new Error('Not captured'));
    await expect(service.capture('order1', 'pay1')).rejects.toThrow('Not captured'); expect(prisma.company.update).not.toHaveBeenCalled();
    expect(razorpay.fetchCapturedPayment).toHaveBeenCalledWith('pay1', 'order1', 39900);
  });
  it('activates only after an atomic claim and binding checks', async () => {
    const { service, prisma } = setup(); await service.capture('order1', 'pay1');
    expect(prisma.subscriptionPayment.updateMany).toHaveBeenCalledWith(expect.objectContaining({ where: expect.objectContaining({ companyId: 'c1', plan: 'PRO', billingCycle: 'MONTHLY', amountPaise: 39900, consumedAt: null }) }));
    expect(prisma.company.update).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ subscriptionPlan: 'PRO', subscriptionStatus: 'ACTIVE' }) }));
    // The paid workspace opens: a user still in onboarding finishes it.
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', onboardingStage: { in: ['PROFILE', 'COMPANY', 'PLAN'] } }, data: { onboardingStage: 'DONE' } });
  });
  it('no longer waits for authenticator setup before checkout (2FA is optional for Google sign-ups)', async () => {
    const { service, razorpay } = setup({ status: 'CHECKOUT_PENDING', orderId: null, securityVerifiedAt: null });
    await expect(service.checkout('i1')).resolves.toMatchObject({ order_id: 'neworder' });
    expect(razorpay.createOrder).toHaveBeenCalled();
  });
  it('accepts duplicate captured webhooks without extending access twice', async () => {
    const { service, prisma } = setup({ status: 'SUBSCRIPTION_ACTIVE' }); await expect(service.capture('order1', 'pay1')).resolves.toBe(true); expect(prisma.company.update).not.toHaveBeenCalled();
  });
  it('rejects replay with a different payment reference', async () => {
    const { service, prisma } = setup({ status: 'SUBSCRIPTION_ACTIVE' }); prisma.subscriptionPayment.findUnique.mockResolvedValue({ status: 'paid', razorpayPaymentId: 'different' });
    await expect(service.capture('order1', 'pay1')).rejects.toThrow('mismatch'); expect(prisma.company.update).not.toHaveBeenCalled();
  });
  it('does not activate expired, cancelled or already consumed transactions', async () => {
    const { service, prisma } = setup({ status: 'EXPIRED' }); prisma.signupIntent.updateMany.mockResolvedValue({ count: 0 });
    await expect(service.capture('order1', 'pay1')).rejects.toThrow('expired'); expect(prisma.company.update).not.toHaveBeenCalled();
  });
  it('rejects cross-tenant membership after payment', async () => {
    // Not a member of the paying company (their memberships there: none).
    const { service, prisma } = setup(); prisma.user.findUnique.mockResolvedValue({ isActive: true, memberships: [] });
    await expect(service.capture('order1', 'pay1')).rejects.toThrow('membership'); expect(prisma.company.update).not.toHaveBeenCalled();
  });
  it('rejects a payer who is only staff in the paying company, whatever they are elsewhere', async () => {
    const { service, prisma } = setup(); prisma.user.findUnique.mockResolvedValue({ isActive: true, memberships: [{ status: 'ACTIVE', role: { name: 'SALES' } }] });
    await expect(service.capture('order1', 'pay1')).rejects.toThrow('membership'); expect(prisma.company.update).not.toHaveBeenCalled();
  });
  it('rejects a plan downgrade instead of applying a tampered association', async () => {
    const { service, prisma } = setup(); prisma.company.findUniqueOrThrow.mockResolvedValue({ id: 'c1', isActive: true, subscriptionPlan: 'PLUS' });
    await expect(service.capture('order1', 'pay1')).rejects.toThrow('plan'); expect(prisma.company.update).not.toHaveBeenCalled();
  });

  it.each<[string, Date | null, boolean]>([
    ['goes on', new Date(Date.now() + 90 * 86_400_000), true], ['has no end', null, true], ['was over before', new Date('2026-01-31T18:30:00Z'), false],
  ])('suspends the latest entitlement purchase once all of it is refunded, and ends its paid time, which %s', async (_, subscriptionEndsAt, endsNow) => {
    const { service, prisma } = setup(); prisma.company.findUniqueOrThrow.mockResolvedValue({ subscriptionEndsAt });
    const asked = Date.now(); prisma.subscriptionPayment.findFirst.mockResolvedValue({ id: 'p1' });
    expect(await service.refund(prisma as any, 'p1', { isWholeSinceNow: true })).toBe(true);
    // The company is held before the latest purchase is looked up.
    expect(prisma.$queryRaw.mock.calls.map(([sql]) => sql.join('?'))).toEqual(['SELECT id FROM companies WHERE id = ?::uuid FOR NO KEY UPDATE']);
    expect(prisma.$queryRaw.mock.invocationCallOrder[0]).toBeLessThan(prisma.subscriptionPayment.findFirst.mock.invocationCallOrder[0]);
    expect(prisma.subscriptionPayment.updateMany).toHaveBeenCalledWith({ where: { id: 'p1', status: { not: 'refunded' } }, data: { status: 'refunded' } });
    expect(prisma.company.update).toHaveBeenCalledWith({ where: { id: 'c1' }, data: { subscriptionStatus: 'SUSPENDED', ...(endsNow && { subscriptionEndsAt: expect.any(Date) }) } });
    const { subscriptionEndsAt: end } = prisma.company.update.mock.calls[0][0].data;
    if (endsNow) expect([end.getTime() >= asked, end.getTime() <= Date.now()]).toEqual([true, true]);
    expect(prisma.signupIntent.update).toHaveBeenCalledWith({ where: { id: 'i1' }, data: { status: 'CANCELLED' } });
  });
  it.each<[string, boolean]>([['the rest of one that is marked as refunded already closes it', true], ['a later message about one that was closed changes nothing', false]])('%s', async (_, isWholeSinceNow) => {
    const { service, prisma } = setup(); prisma.company.findUniqueOrThrow.mockResolvedValue({ subscriptionEndsAt: new Date(Date.now() + 90 * 86_400_000) });
    prisma.subscriptionPayment.findFirst.mockResolvedValue({ id: 'p1' }); prisma.subscriptionPayment.updateMany.mockResolvedValue({ count: 0 });
    expect(await service.refund(prisma as any, 'p1', { isWholeSinceNow })).toBe(isWholeSinceNow);
    expect(prisma.company.update.mock.calls).toEqual(isWholeSinceNow ? [[{ where: { id: 'c1' }, data: { subscriptionStatus: 'SUSPENDED', subscriptionEndsAt: expect.any(Date) } }]] : []);
  });
  it('does not suspend a later purchase when an older payment is refunded', async () => {
    const { service, prisma } = setup(); prisma.subscriptionPayment.findFirst.mockResolvedValue({ id: 'newer' });
    expect(await service.refund(prisma as any, 'older', { isWholeSinceNow: true })).toBe(false); expect(prisma.company.update).not.toHaveBeenCalled();
  });
  it('leaves a payment that opened no workspace alone', async () => {
    const { service, prisma } = setup(); prisma.signupIntent.findUnique.mockResolvedValue(null);
    expect(await service.refund(prisma as any, 'p1', { isWholeSinceNow: true })).toBe(false);
    expect(prisma.subscriptionPayment.updateMany).not.toHaveBeenCalled(); expect(prisma.company.update).not.toHaveBeenCalled();
  });
});

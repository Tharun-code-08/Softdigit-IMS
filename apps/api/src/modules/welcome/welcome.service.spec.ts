import { ConfigService } from '@nestjs/config';
import { Prisma } from '@prisma/client';
import { LEGACY_PRICING_VERSION } from '../../common/plans/billing-quote';
import { orderAmountPaise, toBillingCycle, toSubscriptionPlan } from '../../common/plans/plan-config';
import { RequestContextStore } from '../../common/context/request-context';
import { WelcomeController } from './welcome.controller';
import { WelcomeService } from './welcome.service';

const actor = { id: 'u1' } as never;
const ctx = { ip: '10.0.0.1', userAgent: 'jest' };

function userRow(overrides: Record<string, unknown> = {}) {
  return { id: 'u1', name: 'Asha Rao', email: 'asha@example.com', isActive: true, deletedAt: null, onboardingStage: 'PLAN', roleId: 'role-owner', role: { name: 'OWNER' }, shopId: null, shop: null, ...overrides };
}

function setup(user = userRow(), otpAvailable = true) {
  const prisma = {
    user: { findUnique: jest.fn().mockResolvedValue(user), findFirst: jest.fn().mockResolvedValue(null), findUniqueOrThrow: jest.fn().mockResolvedValue({ onboardingStage: 'DONE' }), update: jest.fn(), updateMany: jest.fn() },
    signupSurvey: { upsert: jest.fn() },
    // The workspace they already have (most recently used active membership): the fixture's
    // `shop.company`, which they own unless a test says otherwise.
    companyMembership: {
      findFirst: jest.fn().mockResolvedValue((user as { shop: { company: unknown } | null }).shop ? { company: (user as unknown as { shop: { company: unknown } }).shop.company, role: { name: 'OWNER' } } : null),
      create: jest.fn(),
    },
    trialClaim: { findUnique: jest.fn().mockResolvedValue(null), findFirst: jest.fn().mockResolvedValue(null), create: jest.fn() },
    signupIntent: { findFirst: jest.fn().mockResolvedValue(null), create: jest.fn().mockResolvedValue({ id: 'checkout-1' }), updateMany: jest.fn() },
    company: { create: jest.fn().mockResolvedValue({ id: 'c1', companyName: "Asha's Workspace" }), update: jest.fn(), findUnique: jest.fn().mockResolvedValue(null) },
    shop: { create: jest.fn().mockResolvedValue({ id: 's1' }), updateMany: jest.fn(), findUnique: jest.fn().mockResolvedValue(null) },
    storageLocation: { create: jest.fn() },
    userConsent: { create: jest.fn(), findFirst: jest.fn().mockResolvedValue(null) },
    oAuthAccount: { findUnique: jest.fn().mockResolvedValue(null) },
    $queryRaw: jest.fn(),
    $transaction: jest.fn(),
  };
  prisma.$transaction.mockImplementation((work: (tx: unknown) => unknown) => work(prisma));
  const otp = { available: jest.fn().mockReturnValue(otpAvailable), isTestMode: jest.fn().mockReturnValue(true), sendVerification: jest.fn().mockResolvedValue({ expiresAt: new Date() }), verifyVerification: jest.fn().mockResolvedValue('pv1') };
  const billing = { checkout: jest.fn().mockResolvedValue({ order_id: 'order_1' }), verify: jest.fn(), setBillingDetails: jest.fn() };
  const lifecycle = { onTrialStarted: jest.fn().mockResolvedValue(undefined) };
  // The real quote service is covered on its own; here it prices with today's catalogue, as with the switch off.
  const quotes = {
    newRulesFor: jest.fn().mockResolvedValue(false),
    quote: jest.fn(async (a: { plan: 'pro' | 'plus'; billing: 'monthly' | 'yearly' }) => {
      const total = orderAmountPaise(a.plan, a.billing);
      return { plan: toSubscriptionPlan(a.plan), billingCycle: toBillingCycle(a.billing), newRules: false, pricingVersion: LEGACY_PRICING_VERSION, changeMode: 'legacy', listPaise: total, discountPaise: 0, creditPaise: 0, netPaise: total, taxPaise: 0, gstPercent: 0, totalPaise: total, bonusMonths: 0, coupon: null, promotion: null };
    }),
  };
  const service = new WelcomeService(prisma as never, new ConfigService({ TERMS_VERSION: '2.0', PRIVACY_POLICY_VERSION: '2.1' }), otp as never, billing as never, lifecycle as never, {} as never, quotes as never);
  return { service, prisma, otp, billing, lifecycle, quotes };
}

describe('Welcome: about you', () => {
  it('saves the answers and moves PROFILE to PLAN; jobRole never touches the workspace role', async () => {
    const { service, prisma } = setup(userRow({ onboardingStage: 'PROFILE' }));
    await service.saveProfile(actor, { jobRole: 'founder', businessSize: '6-20', source: 'linkedin', sourceOther: 'ignored unless other' });
    expect(prisma.signupSurvey.upsert).toHaveBeenCalledWith(expect.objectContaining({ create: expect.objectContaining({ jobRole: 'founder', businessSize: '6-20', source: 'linkedin', sourceOther: null, skippedAt: null }) }));
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', onboardingStage: 'PROFILE' }, data: { onboardingStage: 'PLAN' } });
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
  it('records a skip', async () => {
    const { service, prisma } = setup(userRow({ onboardingStage: 'PROFILE' }));
    await service.saveProfile(actor, { skip: true, jobRole: 'founder' });
    expect(prisma.signupSurvey.upsert.mock.calls[0][0].create).toEqual(expect.objectContaining({ jobRole: null, skippedAt: expect.any(Date) }));
  });
  it('is refused once onboarding is done', async () => {
    const { service } = setup(userRow({ onboardingStage: 'DONE' }));
    await expect(service.saveProfile(actor, { skip: true })).rejects.toThrow('not available');
  });
});

describe('Welcome: plan snapshot', () => {
  it('reports the trial unavailable when no OTP provider is configured (production today)', async () => {
    const { service } = setup(userRow(), false);
    await expect(service.snapshot(actor)).resolves.toMatchObject({ trial: { available: false } });
  });
  it('returns an open checkout to resume after signing in again', async () => {
    const { service, prisma } = setup();
    prisma.signupIntent.findFirst.mockImplementation(({ where }) => (where.amountPaise?.gt === 0 ? { plan: 'PRO', billingCycle: 'YEARLY', amountPaise: 418800, status: 'PAYMENT_PENDING', orderId: 'order_1' } : null));
    await expect(service.snapshot(actor)).resolves.toMatchObject({ stage: 'PLAN', pendingCheckout: { plan: 'pro', billing: 'yearly', status: 'PAYMENT_PENDING', hasOrder: true } });
  });
  it('a user who already had a trial is not eligible again', async () => {
    const { service, prisma } = setup();
    prisma.trialClaim.findUnique.mockResolvedValue({ userId: 'u1' });
    await expect(service.snapshot(actor)).resolves.toMatchObject({ trial: { eligible: false } });
  });
});

describe('Welcome: free trial', () => {
  it('is unavailable without an OTP provider, before any captcha or code', async () => {
    const { service, otp } = setup(userRow(), false);
    await expect(service.startTrial(actor, { mobile: '9876543210' })).rejects.toThrow('not available');
    expect(otp.sendVerification).not.toHaveBeenCalled();
  });
  it('sends a code to the normalised phone', async () => {
    const { service, otp } = setup();
    await expect(service.startTrial(actor, { mobile: '98765 43210' })).resolves.toMatchObject({ phoneMasked: '+91••••••3210', testMode: true });
    expect(otp.sendVerification).toHaveBeenCalledWith('u1', '+919876543210', 'TRIAL');
  });
  it('refuses a second trial for the same user', async () => {
    const { service, prisma, otp } = setup();
    prisma.trialClaim.findFirst.mockResolvedValue({ userId: 'u1', phoneE164: '+919999999999' });
    await expect(service.startTrial(actor, { mobile: '9876543210' })).rejects.toThrow('already used your free trial');
    expect(otp.sendVerification).not.toHaveBeenCalled();
  });
  it('refuses a phone already used for another account’s trial', async () => {
    const { service, prisma } = setup();
    prisma.trialClaim.findFirst.mockResolvedValue({ userId: 'someone-else', phoneE164: '+919876543210' });
    await expect(service.startTrial(actor, { mobile: '9876543210' })).rejects.toThrow('phone number has already been used');
  });
  it('rejects an invalid number', async () => {
    const { service } = setup();
    await expect(service.startTrial(actor, { mobile: '12345678' })).rejects.toThrow('valid mobile');
  });
  it('only the workspace creator can start it', async () => {
    const { service } = setup(userRow({ role: { name: 'SALES' } }));
    await expect(service.startTrial(actor, { mobile: '9876543210' })).rejects.toThrow('administrator');
  });

  const verify = { mobile: '9876543210', code: '000000', agreedToTerms: true as const };
  it('verifies, then creates the workspace, the trial claim and the consent, and finishes onboarding', async () => {
    const { service, prisma, otp, lifecycle } = setup();
    await expect(service.verifyTrial(actor, verify, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(otp.verifyVerification).toHaveBeenCalledWith('u1', '+919876543210', 'TRIAL', '000000');
    expect(prisma.$queryRaw).toHaveBeenCalled(); // user row locked
    // The new shop can receive stock at once: it gets a storage location.
    expect(prisma.storageLocation.create).toHaveBeenCalledWith({ data: { shopId: 's1', code: 'MAIN', name: 'Main store', createdById: 'u1' } });
    expect(prisma.company.create).toHaveBeenCalledWith({ data: expect.objectContaining({ companyName: "Asha's Workspace", subscriptionPlan: 'TRIAL', subscriptionStatus: 'ACTIVE', trialStartsAt: expect.any(Date), trialEndsAt: expect.any(Date) }) });
    expect(prisma.companyMembership.create).toHaveBeenCalledWith({ data: { userId: 'u1', companyId: 'c1', roleId: 'role-owner', defaultShopId: 's1', lastUsedAt: expect.any(Date) } });
    expect(prisma.user.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ shopId: expect.anything() }) }));
    expect(prisma.trialClaim.create).toHaveBeenCalledWith({ data: { phoneE164: '+919876543210', userId: 'u1', companyId: 'c1' } });
    expect(prisma.userConsent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', termsVersion: '2.0', privacyPolicyVersion: '2.1', marketingOptIn: false, ipAddress: '10.0.0.1', acceptedAt: expect.any(Date) }) });
    // The box was not ticked, so the person is not signed up for the Control Center's news and offers.
    expect(prisma.user.update).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ marketingOptIn: true }) }));
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { onboardingStage: 'DONE', onboardingRequired: false } });
    expect(lifecycle.onTrialStarted).toHaveBeenCalledWith(expect.objectContaining({ companyId: 'c1' }));
    // The trial's verified number becomes the account's number, unless it already has one.
    expect(prisma.user.updateMany).toHaveBeenCalledWith({ where: { id: 'u1', phoneE164: null }, data: { phoneE164: '+919876543210', phoneVerifiedAt: expect.any(Date) } });
  });
  it('a number another account already uses is simply not added; the trial still starts', async () => {
    const { service, prisma, lifecycle } = setup();
    prisma.user.updateMany.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    await expect(service.verifyTrial(actor, verify, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(lifecycle.onTrialStarted).toHaveBeenCalled();
  });
  it('never puts a number another account holds on the account without approval', async () => {
    const { service, prisma } = setup();
    prisma.user.findFirst.mockResolvedValue({ id: 'u2' });
    await expect(service.verifyTrial(actor, verify, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(prisma.user.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ phoneE164: '+919876543210' }) }));
  });
  it('when two accounts race for the same phone, the database claim refuses the second', async () => {
    const { service, prisma, lifecycle } = setup();
    prisma.trialClaim.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'x' }));
    await expect(service.verifyTrial(actor, verify, ctx)).rejects.toThrow('phone number has already been used');
    expect(lifecycle.onTrialStarted).not.toHaveBeenCalled();
  });
  it('repeating the call after success creates nothing', async () => {
    const { service, prisma, otp } = setup();
    prisma.trialClaim.findUnique.mockResolvedValue({ userId: 'u1', companyId: 'c1' });
    await expect(service.verifyTrial(actor, verify, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(otp.verifyVerification).not.toHaveBeenCalled();
    expect(prisma.company.create).not.toHaveBeenCalled();
  });
  it('a wrong code creates nothing', async () => {
    const { service, prisma, otp } = setup();
    otp.verifyVerification.mockRejectedValue(new Error('That code is not correct.'));
    await expect(service.verifyTrial(actor, verify, ctx)).rejects.toThrow('not correct');
    expect(prisma.company.create).not.toHaveBeenCalled();
  });
});

describe('Welcome: free trial proven by the Google account (no SMS provider)', () => {
  const linkGoogle = (prisma: ReturnType<typeof setup>['prisma'], subject = 'google-sub-1') => prisma.oAuthAccount.findUnique.mockResolvedValue({ providerSubject: subject });
  const dto = { agreedToTerms: true as const, marketingOptIn: true };

  it('the plan snapshot offers the trial by Google when no OTP provider is configured', async () => {
    const { service, prisma } = setup(userRow(), false);
    linkGoogle(prisma);
    await expect(service.snapshot(actor)).resolves.toMatchObject({ trial: { available: true, method: 'google', testMode: false, eligible: true } });
  });
  it('a phone check, when configured, stays the method (the stronger proof)', async () => {
    const { service, prisma } = setup(userRow(), true);
    linkGoogle(prisma);
    await expect(service.snapshot(actor)).resolves.toMatchObject({ trial: { available: true, method: 'phone' } });
  });
  it('creates the workspace, a claim keyed by the Google account, the consent, and finishes onboarding', async () => {
    const { service, prisma, otp, lifecycle } = setup(userRow(), false);
    linkGoogle(prisma);
    await expect(service.googleTrial(actor, dto, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(prisma.trialClaim.create).toHaveBeenCalledWith({ data: { googleSubject: 'google-sub-1', userId: 'u1', companyId: 'c1' } });
    expect(prisma.company.create.mock.calls[0][0].data).toMatchObject({ subscriptionPlan: 'TRIAL', subscriptionStatus: 'ACTIVE' });
    expect(prisma.shop.updateMany).not.toHaveBeenCalled();
    expect(prisma.userConsent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', marketingOptIn: true }) });
    // A ticked "tips and offers" box is also the person's ask for the Control Center's news and offers.
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { marketingOptIn: true, marketingOptInAt: expect.any(Date), marketingOptInSource: 'signup' } });
    expect(prisma.user.updateMany).not.toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ phoneE164: expect.anything() }) }));
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: { onboardingStage: 'DONE', onboardingRequired: false } });
    expect(otp.verifyVerification).not.toHaveBeenCalled();
    expect(lifecycle.onTrialStarted).toHaveBeenCalled();
  });
  it('with a captcha configured, a browser call needs its token; the phone app (skipCaptcha) does not', async () => {
    const { service, prisma } = setup(userRow(), false);
    (service as unknown as { config: ConfigService }).config = new ConfigService({ TERMS_VERSION: '2.0', PRIVACY_POLICY_VERSION: '2.1', TURNSTILE_SECRET_KEY: 'secret' });
    linkGoogle(prisma);
    await expect(service.googleTrial(actor, dto, ctx)).rejects.toThrow('Captcha');
    expect(prisma.trialClaim.create).not.toHaveBeenCalled();
    await expect(service.googleTrial(actor, dto, ctx, { skipCaptcha: true })).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
  });
  it('is refused for an account with no linked Google account', async () => {
    const { service, prisma } = setup(userRow(), false);
    await expect(service.googleTrial(actor, dto, ctx)).rejects.toThrow('Sign in with Google');
    expect(prisma.trialClaim.create).not.toHaveBeenCalled();
  });
  it('is refused while a phone check is configured', async () => {
    const { service, prisma } = setup(userRow(), true);
    linkGoogle(prisma);
    await expect(service.googleTrial(actor, dto, ctx)).rejects.toThrow('mobile number');
    expect(prisma.trialClaim.create).not.toHaveBeenCalled();
  });
  it('a Google account that already claimed a trial is refused by the database claim', async () => {
    const { service, prisma } = setup(userRow(), false);
    linkGoogle(prisma);
    prisma.trialClaim.create.mockRejectedValue(new Prisma.PrismaClientKnownRequestError('dup', { code: 'P2002', clientVersion: 'test' }));
    await expect(service.googleTrial(actor, dto, ctx)).rejects.toThrow('This Google account has already been used for a free trial');
    expect(prisma.user.update).not.toHaveBeenCalled();
  });
  it('repeating the call after success creates nothing', async () => {
    const { service, prisma } = setup(userRow(), false);
    linkGoogle(prisma);
    prisma.trialClaim.findUnique.mockResolvedValue({ userId: 'u1', companyId: 'c1' });
    await expect(service.googleTrial(actor, dto, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(prisma.trialClaim.create).not.toHaveBeenCalled();
  });
  it('a double submit: the request that waited on the lock gets the same success, and nothing is created twice', async () => {
    const { service, prisma, lifecycle } = setup(userRow(), false);
    linkGoogle(prisma);
    prisma.trialClaim.findUnique.mockResolvedValueOnce(null).mockResolvedValueOnce({ userId: 'u1', companyId: 'c1' });
    await expect(service.googleTrial(actor, dto, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(prisma.trialClaim.create).not.toHaveBeenCalled();
    expect(lifecycle.onTrialStarted).not.toHaveBeenCalled();
  });
  it('a retry after success still succeeds once an SMS provider is configured', async () => {
    const { service, prisma } = setup(userRow(), true);
    prisma.trialClaim.findUnique.mockResolvedValue({ userId: 'u1', companyId: 'c1' });
    await expect(service.googleTrial(actor, dto, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
  });
  it('only the workspace creator can start it', async () => {
    const { service, prisma } = setup(userRow({ role: { name: 'STAFF' } }), false);
    linkGoogle(prisma);
    await expect(service.googleTrial(actor, dto, ctx)).rejects.toThrow('administrator');
    expect(prisma.trialClaim.create).not.toHaveBeenCalled();
  });
});

describe('Welcome: Pro or Plus checkout and recovery', () => {
  const dto = { plan: 'pro' as const, billing: 'yearly' as const, agreedToTerms: true as const, marketingOptIn: true };
  it('creates a suspended workspace, records consent, and opens a server-priced checkout', async () => {
    const { service, prisma, billing } = setup();
    await expect(service.checkout(actor, dto, ctx)).resolves.toEqual({ order_id: 'order_1' });
    expect(prisma.company.create).toHaveBeenCalledWith({ data: expect.objectContaining({ subscriptionStatus: 'SUSPENDED', trialEndsAt: new Date(0) }) });
    expect(prisma.userConsent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ marketingOptIn: true, termsVersion: '2.0' }) });
    expect(prisma.user.update).toHaveBeenCalledWith({ where: { id: 'u1' }, data: expect.objectContaining({ marketingOptIn: true, marketingOptInSource: 'signup' }) });
    expect(prisma.signupIntent.create).toHaveBeenCalledWith({ data: expect.objectContaining({ userId: 'u1', companyId: 'c1', plan: 'PRO', billingCycle: 'YEARLY', amountPaise: expect.any(Number), status: 'CHECKOUT_PENDING' }) });
    expect(prisma.signupIntent.create.mock.calls[0][0].data.amountPaise).toBeGreaterThan(0);
    expect(billing.checkout).toHaveBeenCalledWith('checkout-1');
  });
  it('resumes an open checkout for the same plan (same order, no new intent)', async () => {
    const { service, prisma, billing } = setup(userRow({ shopId: 's1', shop: { company: { id: 'c1' } } }));
    prisma.signupIntent.findFirst.mockResolvedValue({ id: 'open-1', plan: 'PRO', billingCycle: 'YEARLY', pricingVersion: LEGACY_PRICING_VERSION, amountPaise: orderAmountPaise('pro', 'yearly') });
    await service.checkout(actor, dto, ctx);
    expect(prisma.signupIntent.create).not.toHaveBeenCalled();
    expect(prisma.signupIntent.updateMany).not.toHaveBeenCalled();
    expect(billing.checkout).toHaveBeenCalledWith('open-1');
  });
  it('keeps corrected invoice details on a resumed checkout, and leaves them alone when none are sent', async () => {
    const { service, prisma, billing } = setup(userRow({ shopId: 's1', shop: { company: { id: 'c1' } } }));
    prisma.signupIntent.findFirst.mockResolvedValue({ id: 'open-1', plan: 'PRO', billingCycle: 'YEARLY', pricingVersion: LEGACY_PRICING_VERSION, amountPaise: orderAmountPaise('pro', 'yearly') });
    await service.checkout(actor, dto, ctx);
    expect(billing.setBillingDetails).not.toHaveBeenCalled();
    await service.checkout(actor, { ...dto, billingDetails: { legalName: 'Rao Traders' } }, ctx);
    expect(billing.setBillingDetails).toHaveBeenCalledWith('open-1', expect.objectContaining({ legalName: 'Rao Traders' }), prisma);
    expect(prisma.signupIntent.create).not.toHaveBeenCalled();
  });
  it('quotes the order the same way checkout prices it, and creates nothing', async () => {
    const { service, prisma, billing, quotes } = setup();
    await expect(service.quote(actor, { plan: 'pro', billing: 'yearly', couponCode: 'SAVE' })).resolves.toMatchObject({ totalPaise: orderAmountPaise('pro', 'yearly'), couponCode: null });
    expect(quotes.quote).toHaveBeenCalledWith({ companyId: null, plan: 'pro', billing: 'yearly', couponCode: 'SAVE' });
    expect(prisma.signupIntent.create).not.toHaveBeenCalled();
    expect(prisma.company.create).not.toHaveBeenCalled();
    expect(billing.checkout).not.toHaveBeenCalled();
  });
  it('quotes only for the workspace creator', async () => {
    const { service } = setup(userRow({ role: { name: 'VIEWER' } }));
    await expect(service.quote(actor, { plan: 'pro', billing: 'yearly' })).rejects.toThrow('administrator');
  });
  it('switching plan before paying cancels only the unpaid checkout', async () => {
    const { service, prisma } = setup(userRow({ shopId: 's1', shop: { company: { id: 'c1' } } }));
    prisma.signupIntent.findFirst.mockResolvedValue({ id: 'open-1', plan: 'PLUS', billingCycle: 'MONTHLY' });
    await service.checkout(actor, dto, ctx);
    expect(prisma.signupIntent.updateMany).toHaveBeenCalledWith({ where: { id: 'open-1', status: { in: ['CHECKOUT_PENDING', 'PAYMENT_PENDING'] } }, data: { status: 'CANCELLED' } });
    expect(prisma.company.create).not.toHaveBeenCalled(); // the existing workspace is reused
    expect(prisma.signupIntent.create).toHaveBeenCalled();
  });
  it('verifies a payment only against the signed-in user’s own checkout', async () => {
    const { service, prisma, billing } = setup();
    await expect(service.verifyPayment(actor, 'order_x', 'pay', 'sig')).rejects.toThrow('verification failed');
    expect(prisma.signupIntent.findFirst).toHaveBeenCalledWith({ where: { orderId: 'order_x', userId: 'u1' } });
    expect(billing.verify).not.toHaveBeenCalled();
  });
  it('repeated verification (or a webhook first) still reports the finished stage', async () => {
    const { service, prisma, billing } = setup();
    prisma.signupIntent.findFirst.mockResolvedValue({ id: 'checkout-1' });
    await expect(service.verifyPayment(actor, 'order_1', 'pay', 'sig')).resolves.toEqual({ ok: true, stage: 'DONE' });
    await expect(service.verifyPayment(actor, 'order_1', 'pay', 'sig')).resolves.toEqual({ ok: true, stage: 'DONE' });
    expect(billing.verify).toHaveBeenCalledTimes(2);
  });
  it('"choose a different plan" cancels only open checkouts', async () => {
    const { service, prisma } = setup();
    await service.cancelCheckout(actor);
    expect(prisma.signupIntent.updateMany).toHaveBeenCalledWith({ where: expect.objectContaining({ userId: 'u1', status: { in: ['CHECKOUT_PENDING', 'PAYMENT_PENDING'] } }), data: { status: 'CANCELLED' } });
  });
  it('only the workspace creator can buy', async () => {
    const { service } = setup(userRow({ role: { name: 'VIEWER' } }));
    await expect(service.checkout(actor, dto, ctx)).rejects.toThrow('administrator');
  });
});

describe('Welcome: never takes over a company the person merely joined (multi-workspace 4d)', () => {
  const joined = userRow({ shopId: 's-b', shop: { company: { id: 'B', paidActivatedAt: null, trialStartsAt: null } } });

  it('refuses to start a trial on a workspace where they are staff, not owner', async () => {
    const { service, prisma, billing } = setup(joined);
    prisma.companyMembership.findFirst.mockResolvedValue({ company: (joined.shop as unknown as { company: unknown }).company, role: { name: 'SALES' } });
    prisma.signupIntent.findFirst.mockResolvedValue(null);
    await expect(service.verifyTrial(actor, { mobile: '9876543210', code: '000000', agreedToTerms: true }, ctx)).rejects.toThrow('already work in a workspace');
    expect(prisma.company.update).not.toHaveBeenCalled();
    expect(billing.checkout).not.toHaveBeenCalled();
  });
});

describe('Welcome: free trial with a number the account already verified (mobile P6)', () => {
  const dto = { agreedToTerms: true as const };
  const verified = { phoneE164: '+919876543210', phoneVerifiedAt: new Date() };

  it('the plan snapshot says the number is verified (and offers the trial even without SMS)', async () => {
    const { service } = setup(userRow(verified), false);
    await expect(service.snapshot(actor)).resolves.toMatchObject({ trial: { available: true, phoneVerified: true, phoneMasked: '+91••••••3210', method: null } });
    const plain = setup(userRow(), true);
    await expect(plain.service.snapshot(actor)).resolves.toMatchObject({ trial: { phoneVerified: false, phoneMasked: null, method: 'phone' } });
  });

  it('starts the trial with that number as the proof, without sending a code', async () => {
    const { service, prisma, otp } = setup(userRow(verified));
    prisma.user.findUnique.mockImplementation(async (args: { select?: unknown }) => (args.select ? verified : userRow(verified)));
    await expect(service.verifiedPhoneTrial(actor, dto, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
    expect(prisma.trialClaim.create).toHaveBeenCalledWith({ data: { phoneE164: '+919876543210', userId: 'u1', companyId: 'c1' } });
    expect(otp.sendVerification).not.toHaveBeenCalled();
  });

  it('does not ask for the terms again when they were accepted at sign-up (same versions)', async () => {
    const { service, prisma } = setup(userRow(verified));
    prisma.user.findUnique.mockImplementation(async (args: { select?: unknown }) => (args.select ? verified : userRow(verified)));
    await expect(service.verifiedPhoneTrial(actor, {}, ctx)).rejects.toThrow('Accept the terms and privacy policy');
    expect(prisma.company.create).not.toHaveBeenCalled();
    prisma.userConsent.findFirst.mockResolvedValue({ id: 'consent-1' });
    await expect(service.snapshot(actor)).resolves.toMatchObject({ termsAccepted: true });
    await expect(service.verifiedPhoneTrial(actor, {}, ctx)).resolves.toEqual({ stage: 'DONE', companyId: 'c1' });
  });

  it('refuses an account with no verified number, and a number already used for a trial', async () => {
    const none = setup(userRow());
    none.prisma.user.findUnique.mockImplementation(async (args: { select?: unknown }) => (args.select ? { phoneE164: null, phoneVerifiedAt: null } : userRow()));
    await expect(none.service.verifiedPhoneTrial(actor, dto, ctx)).rejects.toThrow('Verify your mobile number');
    const used = setup(userRow(verified));
    used.prisma.user.findUnique.mockImplementation(async (args: { select?: unknown }) => (args.select ? verified : userRow(verified)));
    used.prisma.trialClaim.findUnique.mockImplementation(async (args: { where: { phoneE164?: string } }) => (args.where.phoneE164 ? { userId: 'other' } : null));
    await expect(used.service.verifiedPhoneTrial(actor, dto, ctx)).rejects.toThrow('already been used for a free trial');
    expect(used.prisma.company.create).not.toHaveBeenCalled();
  });
});

describe('Welcome: the trial from the phone app', () => {
  const fromPhone = <T>(fn: () => T) => RequestContextStore.run({ requestId: 'r', client: 'mobile-app' }, fn);
  const withCaptcha = () => {
    const built = setup();
    const service = new WelcomeService(built.prisma as never, new ConfigService({ TURNSTILE_SECRET_KEY: 'x' }), built.otp as never, built.billing as never, built.lifecycle as never, {} as never, built.quotes as never);
    return { ...built, service };
  };

  it('asks a browser for the captcha and not the phone app, whose code is limited by its network', async () => {
    const { service, otp } = withCaptcha();
    await expect(service.startTrial(actor, { mobile: '9876543210' })).rejects.toThrow('Captcha');
    await expect(service.startTrial(actor, { mobile: '9876543210' }, { withoutCaptchaFrom: '10.0.0.9' })).resolves.toMatchObject({ testMode: true });
    expect(otp.sendVerification).toHaveBeenCalledTimes(1);
    expect(otp.sendVerification).toHaveBeenCalledWith('u1', '+919876543210', 'TRIAL', 'sms', '10.0.0.9');
  });

  it('skips it only for the phone app’s own signed request', () => {
    const welcome = { startTrial: jest.fn() };
    const controller = new WelcomeController(welcome as never, new ConfigService({}));
    const request = (headers: Record<string, string>) => ({ headers, cookies: {}, ip: '10.0.0.9' }) as never;
    const bearer = { authorization: 'Bearer token' };
    const dto = { mobile: '9876543210' };
    const cases: Array<[boolean, Record<string, string>, boolean]> = [
      [true, bearer, true],
      [false, bearer, false],
      [true, {}, false],
      [true, { ...bearer, origin: 'https://app.example.com' }, false],
    ];
    for (const [phone, headers, skip] of cases) {
      welcome.startTrial.mockClear();
      const call = () => controller.startTrial(actor, dto, request(headers));
      if (phone) fromPhone(call);
      else call();
      expect(welcome.startTrial).toHaveBeenCalledWith(actor, dto, skip ? { withoutCaptchaFrom: '10.0.0.9' } : {});
    }
  });

  it('refuses without naming a plan that is no longer sold; the website keeps its words', async () => {
    const used = () => {
      const built = setup();
      built.prisma.trialClaim.findFirst.mockResolvedValue({ userId: 'u1' });
      return built.service.startTrial(actor, { mobile: '9876543210' });
    };
    await expect(fromPhone(used)).rejects.toThrow('You have already used your free trial. Plans are bought on our website.');
    await expect(used()).rejects.toThrow('Choose Pro or Plus to continue.');
    await expect(fromPhone(() => setup(userRow(), false).service.startTrial(actor, { mobile: '9876543210' }))).rejects.toThrow('Plans are bought on our website.');
    await expect(fromPhone(() => setup(userRow(), false).service.googleTrial(actor, { agreedToTerms: true }, ctx))).rejects.toThrow('Sign in with Google to start the free trial. Plans are bought on our website.');
  });
});
